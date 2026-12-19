import type { Goal, YMD } from '../types';
import { WEEK1_START, WEEKS_IN_2027, diffDays, week2027Of, weekEnd2027, weekStart2027 } from './dates';

export interface CheckInWindow {
  /** ISO week of 2027 that contains today, or null before 4 Jan 2027 / after the year. */
  currentWeek: number | null;
  /** Number of weeks that have started (0 before the year, 52 after it). */
  openThrough: number;
}

export function checkInWindow(today: YMD): CheckInWindow {
  const week = week2027Of(today);
  if (week !== null) return { currentWeek: week, openThrough: week };
  return diffDays(WEEK1_START, today) < 0
    ? { currentWeek: null, openThrough: 0 }
    : { currentWeek: null, openThrough: WEEKS_IN_2027 };
}

/**
 * Consecutive checked-in weeks ending at the current week. A week that is
 * still in progress and not yet checked in does not break the streak.
 */
export function currentStreak(doneWeeks: ReadonlySet<number>, today: YMD): number {
  const { openThrough } = checkInWindow(today);
  if (openThrough === 0) return 0;
  let week = doneWeeks.has(openThrough) ? openThrough : openThrough - 1;
  let streak = 0;
  while (week >= 1 && doneWeeks.has(week)) {
    streak++;
    week--;
  }
  return streak;
}

export function longestStreak(doneWeeks: ReadonlySet<number>): number {
  let best = 0;
  let run = 0;
  for (let week = 1; week <= WEEKS_IN_2027; week++) {
    run = doneWeeks.has(week) ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

/** Active goals with no milestone ticked off during the given week. */
export function goalsWithoutProgress(goals: readonly Goal[], week: number): Goal[] {
  const start = weekStart2027(week);
  const end = weekEnd2027(week);
  return goals.filter(
    (g) =>
      !g.achieved &&
      !g.archived &&
      !g.milestones.some((m) => m.done && m.doneAt !== null && m.doneAt >= start && m.doneAt <= end),
  );
}
