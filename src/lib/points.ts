import type { AppData, Goal } from '../types';
import { WEEKS_IN_2027 } from './dates';

/** Elevation points. Change the scoring here and nowhere else. */
export const POINTS = {
  milestone: 1,
  checkIn: 1,
  race: 5,
  goal: 10,
} as const;

export interface Elevation {
  earned: number;
  planned: number;
  /** earned / planned, 0–1; 0 when nothing is planned. */
  progress: number;
  goalsAchieved: number;
  goalsTotal: number;
  racesFinished: number;
  racesTotal: number;
  milestonesDone: number;
  milestonesTotal: number;
  checkInsDone: number;
}

/**
 * A goal is part of the plan unless it was archived before being achieved.
 * (Archiving an achieved goal only hides it; the elevation stays earned.)
 */
export function goalCounts(goal: Goal): boolean {
  return !goal.archived || goal.achieved;
}

export function validCheckInWeeks(data: AppData): Set<number> {
  const weeks = new Set<number>();
  for (const c of data.checkIns) {
    if (Number.isInteger(c.week) && c.week >= 1 && c.week <= WEEKS_IN_2027) weeks.add(c.week);
  }
  return weeks;
}

/**
 * Whole-number percentage for display. Rounds down and never shows 100 until
 * the summit is truly reached (99.6% is "99%", not "100%").
 */
export function percentBuilt(progress: number): number {
  if (!Number.isFinite(progress) || progress <= 0) return 0;
  if (progress >= 1) return 100;
  return Math.min(99, Math.floor(progress * 100));
}

export function computeElevation(data: AppData, weeksPlanned: number = WEEKS_IN_2027): Elevation {
  const goals = data.goals.filter(goalCounts);
  const goalsAchieved = goals.filter((g) => g.achieved).length;
  const milestonesTotal = goals.reduce((n, g) => n + g.milestones.length, 0);
  const milestonesDone = goals.reduce((n, g) => n + g.milestones.filter((m) => m.done).length, 0);

  // A race marked DNS/DNF can no longer be finished, so it is not "planned" elevation.
  const races = data.races.filter((r) => r.status !== 'dns-dnf');
  const racesFinished = races.filter((r) => r.status === 'finished').length;

  const checkInsDone = Math.min(validCheckInWeeks(data).size, weeksPlanned);

  const planned =
    goals.length * POINTS.goal +
    milestonesTotal * POINTS.milestone +
    races.length * POINTS.race +
    weeksPlanned * POINTS.checkIn;
  const earned =
    goalsAchieved * POINTS.goal +
    milestonesDone * POINTS.milestone +
    racesFinished * POINTS.race +
    checkInsDone * POINTS.checkIn;

  return {
    earned,
    planned,
    progress: planned > 0 ? Math.min(1, earned / planned) : 0,
    goalsAchieved,
    goalsTotal: goals.length,
    racesFinished,
    racesTotal: races.length,
    milestonesDone,
    milestonesTotal,
    checkInsDone,
  };
}
