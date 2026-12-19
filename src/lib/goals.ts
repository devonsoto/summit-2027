import type { Goal } from '../types';

/** The confidence rating below which the app suggests making the goal easier to start. */
export const CONFIDENCE_FLOOR = 7;

export type PlanStep = 'specific' | 'why' | 'control' | 'obstacle' | 'ifthen' | 'milestones' | 'confidence';

export interface PlanGap {
  step: PlanStep;
  message: string;
}

/**
 * Which of the seven planning steps are still thin for a goal. Skipping is
 * allowed in the walkthrough; this is how the app keeps the gaps visible.
 */
export function planGaps(goal: Goal): PlanGap[] {
  const gaps: PlanGap[] = [];
  if (goal.target.trim() === '') gaps.push({ step: 'specific', message: 'Say how you will measure it.' });
  if (goal.why.trim() === '') gaps.push({ step: 'why', message: 'Write down why it matters to you.' });
  else if (goal.motive === 'should') {
    gaps.push({ step: 'why', message: 'You marked this as a “should”. Reframe it so it is yours, or let it go.' });
  }
  if (goal.control.trim() === '') gaps.push({ step: 'control', message: 'Name the part that is in your control.' });
  if (goal.obstacle.trim() === '') gaps.push({ step: 'obstacle', message: 'Name your main inner obstacle.' });
  if (!goal.ifThens.some((p) => p.situation.trim() !== '' && p.action.trim() !== '')) {
    gaps.push({ step: 'ifthen', message: 'Add at least one complete if–then plan.' });
  }
  if (goal.milestones.length === 0) gaps.push({ step: 'milestones', message: 'Add a first milestone.' });
  if (goal.confidence === null) gaps.push({ step: 'confidence', message: 'Rate your confidence.' });
  else if (goal.confidence < CONFIDENCE_FLOOR) {
    gaps.push({ step: 'confidence', message: `Confidence is below ${CONFIDENCE_FLOOR}: shrink the goal or add a nearer milestone.` });
  }
  return gaps;
}

export const PLAN_STEP_COUNT = 7;

/** Number of the seven steps that are in good shape (0–7). */
export function planStepsComplete(goal: Goal): number {
  return PLAN_STEP_COUNT - new Set(planGaps(goal).map((g) => g.step)).size;
}

/** A goal he has said is his own, with a reason written down. */
export function isOwned(goal: Goal): boolean {
  return goal.motive === 'want' && goal.why.trim() !== '';
}
