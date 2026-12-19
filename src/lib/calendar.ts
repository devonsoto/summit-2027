import type { AppData, Priority, RaceStatus, YMD } from '../types';
import { YEAR, isIn2027, parseYMD, weekdayIndex } from './dates';
import { goalCounts } from './points';

export type DayItem =
  | { kind: 'race'; id: string; title: string; priority: Priority; status: RaceStatus }
  | { kind: 'deadline'; goalId: string; title: string; achieved: boolean }
  | { kind: 'milestone'; goalId: string; id: string; title: string; goalTitle: string; done: boolean }
  | { kind: 'checkin'; week: number };

/** Everything that sits on a calendar day, keyed by 'YYYY-MM-DD'. */
export function buildDayIndex(data: AppData): Map<YMD, DayItem[]> {
  const index = new Map<YMD, DayItem[]>();
  const add = (date: string, item: DayItem) => {
    if (!isIn2027(date)) return;
    const list = index.get(date);
    if (list) list.push(item);
    else index.set(date, [item]);
  };
  for (const race of data.races) {
    add(race.date, { kind: 'race', id: race.id, title: race.name, priority: race.priority, status: race.status });
  }
  for (const goal of data.goals) {
    if (!goalCounts(goal)) continue;
    add(goal.deadline, { kind: 'deadline', goalId: goal.id, title: goal.title, achieved: goal.achieved });
    for (const m of goal.milestones) {
      add(m.date, { kind: 'milestone', goalId: goal.id, id: m.id, title: m.title, goalTitle: goal.title, done: m.done });
    }
  }
  for (const checkIn of data.checkIns) {
    add(checkIn.completedAt, { kind: 'checkin', week: checkIn.week });
  }
  return index;
}

export type FreshStart = 'new-year' | 'month-start' | 'first-monday' | 'birthday';

export const FRESH_START_LABELS: Record<FreshStart, string> = {
  'new-year': 'New Year’s Day',
  'month-start': 'First day of the month',
  'first-monday': 'First Monday of the month',
  birthday: 'Your birthday',
};

/** Why a date in 2027 is flagged as a fresh-start date (empty when it is not). */
export function freshStartReasons(date: YMD, birthday: string | null): FreshStart[] {
  const p = parseYMD(date);
  if (!p || p.year !== YEAR) return [];
  const reasons: FreshStart[] = [];
  if (p.month === 1 && p.day === 1) reasons.push('new-year');
  else if (p.day === 1) reasons.push('month-start');
  if (p.day <= 7 && weekdayIndex(date) === 0) reasons.push('first-monday');
  if (birthday && birthday === date.slice(5)) reasons.push('birthday');
  return reasons;
}

/** 'MM-DD' that exists in 2027, else null. */
export function normaliseBirthday(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{2}-\d{2}$/.test(value)) return null;
  return parseYMD(`${YEAR}-${value}`) ? value : null;
}
