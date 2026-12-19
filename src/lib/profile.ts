/**
 * The elevation profile: cumulative points planned and earned across 2027.
 * Pure maths on local 'YYYY-MM-DD' dates; the chart component only draws it.
 */
import type { AppData, Priority, YMD } from '../types';
import {
  MONTH_NAMES, WEEKS_IN_2027, YEAR, YEAR_END, YEAR_START, daysInMonth, toEpochDay, toYMD, weekEnd2027, weekStart2027,
} from './dates';
import { POINTS, goalCounts, validCheckInWeeks } from './points';

export interface ProfileEvent {
  date: YMD;
  points: number;
}

export interface Step {
  date: YMD;
  /** Cumulative points from this date onward. */
  value: number;
}

export interface WeekRow {
  week: number;
  start: YMD;
  /** Last day of the week inside 2027 (week 52 runs into January 2028). */
  end: YMD;
  planned: number;
  /** Cumulative points earned by the end of the week; null for weeks that have not started. */
  earned: number | null;
  /**
   * The day the comparison is made on: the end of the week, or today when the
   * week is still in progress. Null for weeks that have not started.
   */
  asOf: YMD | null;
  /** What the plan asked for by `asOf`. */
  plannedAsOf: number | null;
  /** Earned minus planned, both as of `asOf` (positive = ahead). The chart's summary uses the same number. */
  gap: number | null;
}

export interface MonthRow {
  month: number;
  name: string;
  planned: number;
  earned: number | null;
}

export interface ProfileMarker {
  kind: 'race' | 'deadline';
  date: YMD;
  title: string;
  priority?: Priority;
  done: boolean;
}

export interface Profile {
  planned: Step[];
  earned: Step[];
  /** Last day the earned series is drawn to: today, held inside 2027. Null before the year starts with nothing earned. */
  earnedThrough: YMD | null;
  weeks: WeekRow[];
  months: MonthRow[];
  markers: ProfileMarker[];
  totalPlanned: number;
  totalEarned: number;
  /** True when the plan holds nothing but the weekly check-ins. */
  onlyCheckIns: boolean;
}

/** Hold a date inside 2027 so every event lands on the chart. */
export function clampTo2027(date: YMD): YMD {
  if (date < YEAR_START) return YEAR_START;
  if (date > YEAR_END) return YEAR_END;
  return date;
}

/** Everything in the plan as (date, points), dated by when it is planned to happen. */
export function plannedEvents(data: AppData): ProfileEvent[] {
  const events: ProfileEvent[] = [];
  for (const goal of data.goals.filter(goalCounts)) {
    events.push({ date: clampTo2027(goal.deadline), points: POINTS.goal });
    for (const m of goal.milestones) {
      // An undated milestone is planned for the goal's deadline at the latest.
      events.push({ date: clampTo2027(m.date !== '' ? m.date : goal.deadline), points: POINTS.milestone });
    }
  }
  for (const race of data.races) {
    if (race.status !== 'dns-dnf') events.push({ date: clampTo2027(race.date), points: POINTS.race });
  }
  for (let week = 1; week <= WEEKS_IN_2027; week++) {
    events.push({ date: clampTo2027(weekEnd2027(week)), points: POINTS.checkIn });
  }
  return events;
}

/** Everything completed as (date, points), dated by when it was completed. */
export function earnedEvents(data: AppData): ProfileEvent[] {
  const events: ProfileEvent[] = [];
  for (const goal of data.goals.filter(goalCounts)) {
    if (goal.achieved) events.push({ date: clampTo2027(goal.achievedAt ?? goal.deadline), points: POINTS.goal });
    for (const m of goal.milestones) {
      if (m.done) events.push({ date: clampTo2027(m.doneAt ?? (m.date !== '' ? m.date : goal.deadline)), points: POINTS.milestone });
    }
  }
  for (const race of data.races) {
    if (race.status === 'finished') events.push({ date: clampTo2027(race.finishedAt ?? race.date), points: POINTS.race });
  }
  const weeks = validCheckInWeeks(data);
  const seen = new Set<number>();
  for (const checkIn of data.checkIns) {
    if (!weeks.has(checkIn.week) || seen.has(checkIn.week)) continue;
    seen.add(checkIn.week);
    events.push({ date: clampTo2027(checkIn.completedAt), points: POINTS.checkIn });
  }
  return events;
}

/** Running total as a step series: starts at 0 on 1 January, one step per date that has events. */
export function cumulative(events: readonly ProfileEvent[]): Step[] {
  const byDate = new Map<YMD, number>();
  for (const e of events) byDate.set(e.date, (byDate.get(e.date) ?? 0) + e.points);
  const dates = [...byDate.keys()].sort();
  const steps: Step[] = [];
  let total = 0;
  if (dates[0] !== YEAR_START) steps.push({ date: YEAR_START, value: 0 });
  for (const date of dates) {
    total += byDate.get(date) ?? 0;
    steps.push({ date, value: total });
  }
  return steps;
}

/** Value of a step series on a given day. */
export function valueOn(steps: readonly Step[], date: YMD): number {
  let value = 0;
  for (const step of steps) {
    if (step.date > date) break;
    value = step.value;
  }
  return value;
}

export function buildProfile(data: AppData, today: YMD): Profile {
  const planned = cumulative(plannedEvents(data));
  const earnedAll = earnedEvents(data);
  const totalEarned = earnedAll.reduce((n, e) => n + e.points, 0);

  // Before 2027 there is no "today" on the chart; anything already earned shows as a starting step on 1 January.
  let earnedThrough: YMD | null = today < YEAR_START ? (totalEarned > 0 ? YEAR_START : null) : clampTo2027(today);
  // Items given a completion date later than today (imported data, or a device clock that moved) still count.
  const lastEarned = earnedAll.reduce<YMD>((latest, e) => (e.date > latest ? e.date : latest), YEAR_START);
  if (earnedThrough !== null && totalEarned > 0 && lastEarned > earnedThrough) earnedThrough = lastEarned;

  const earned = earnedThrough === null ? [] : cumulative(earnedAll);
  if (earnedThrough !== null && earned[earned.length - 1]?.date !== earnedThrough) {
    earned.push({ date: earnedThrough, value: totalEarned });
  }

  const weeks: WeekRow[] = [];
  for (let week = 1; week <= WEEKS_IN_2027; week++) {
    const start = weekStart2027(week);
    const end = clampTo2027(weekEnd2027(week));
    const started = earnedThrough !== null && start <= earnedThrough;
    const asOf = started && earnedThrough !== null ? (earnedThrough < end ? earnedThrough : end) : null;
    const plannedAsOf = asOf !== null ? valueOn(planned, asOf) : null;
    weeks.push({
      week,
      start,
      end,
      planned: valueOn(planned, end),
      earned: started ? valueOn(earned, end) : null,
      asOf,
      plannedAsOf,
      gap: asOf !== null && plannedAsOf !== null ? valueOn(earned, asOf) - plannedAsOf : null,
    });
  }

  const months: MonthRow[] = MONTH_NAMES.map((name, i) => {
    const first = toYMD(YEAR, i + 1, 1);
    const last = toYMD(YEAR, i + 1, daysInMonth(YEAR, i + 1));
    return {
      month: i + 1,
      name,
      planned: valueOn(planned, last),
      earned: earnedThrough !== null && first <= earnedThrough ? valueOn(earned, last) : null,
    };
  });

  const markers: ProfileMarker[] = [];
  for (const race of data.races) {
    if (race.status === 'dns-dnf') continue;
    markers.push({ kind: 'race', date: clampTo2027(race.date), title: race.name, priority: race.priority, done: race.status === 'finished' });
  }
  for (const goal of data.goals.filter(goalCounts)) {
    markers.push({ kind: 'deadline', date: clampTo2027(goal.deadline), title: goal.title, done: goal.achieved });
  }
  markers.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));

  return {
    planned,
    earned,
    earnedThrough,
    weeks,
    months,
    markers,
    totalPlanned: planned[planned.length - 1]?.value ?? 0,
    totalEarned,
    onlyCheckIns: data.goals.filter(goalCounts).length === 0 && data.races.every((r) => r.status === 'dns-dnf'),
  };
}

/** Day number within 2027, 0 for 1 January … 364 for 31 December. */
export function dayOfYear(date: YMD): number {
  return toEpochDay(clampTo2027(date)) - toEpochDay(YEAR_START);
}

/**
 * Earned minus planned as of the last day of the earned line (today, during 2027).
 * The tooltip for that day's week reports the same figure. Null before the line starts.
 */
export function paceGap(profile: Profile): number | null {
  if (profile.earnedThrough === null) return null;
  return profile.totalEarned - valueOn(profile.planned, profile.earnedThrough);
}

/** One-sentence description of the profile for screen readers. */
export function describeProfile(profile: Profile): string {
  const base = `Cumulative elevation across 2027. ${profile.totalEarned} of ${profile.totalPlanned} planned points earned`;
  if (profile.earnedThrough === null) return `${base}. The earned line starts in January 2027.`;
  const gap = paceGap(profile) ?? 0;
  const pace = gap === 0 ? 'level with the plan' : gap > 0 ? `${gap} ahead of the plan` : `${-gap} behind the plan`;
  return `${base}, ${pace} for this point in the year.`;
}
