import { describe, expect, it } from 'vitest';
import { PLAN_STEP_COUNT, isOwned, planGaps, planStepsComplete } from './goals';
import { makeGoal, makeMilestone } from './testdata';

const full = () =>
  makeGoal({
    target: 'Under 5:30', why: 'Because I want to', motive: 'want', goalType: 'process', control: 'Sessions done',
    obstacle: 'Skipping swims', ifThens: [{ id: 'i', situation: 'it is 6am', action: 'get in the pool' }],
    milestones: [makeMilestone()], confidence: 8,
  });

describe('planGaps', () => {
  it('a fully planned goal has no gaps', () => {
    expect(planGaps(full())).toEqual([]);
    expect(planStepsComplete(full())).toBe(PLAN_STEP_COUNT);
  });

  it('a bare goal is missing every optional step', () => {
    const gaps = planGaps(makeGoal());
    expect(gaps.map((g) => g.step)).toEqual(['specific', 'why', 'control', 'obstacle', 'ifthen', 'milestones', 'confidence']);
    expect(planStepsComplete(makeGoal())).toBe(0);
  });

  it('flags a "should" goal, a half-written if-then plan and low confidence', () => {
    const goal = { ...full(), motive: 'should' as const, ifThens: [{ id: 'i', situation: 'it rains', action: ' ' }], confidence: 6 };
    expect(planGaps(goal).map((g) => g.step)).toEqual(['why', 'ifthen', 'confidence']);
    expect(planStepsComplete(goal)).toBe(4);
  });

  it('confidence of exactly 7 is enough', () => {
    expect(planGaps({ ...full(), confidence: 7 })).toEqual([]);
  });
});

describe('isOwned', () => {
  it('needs both a chosen "want" and a written why', () => {
    expect(isOwned(full())).toBe(true);
    expect(isOwned({ ...full(), why: ' ' })).toBe(false);
    expect(isOwned({ ...full(), motive: 'should' })).toBe(false);
    expect(isOwned({ ...full(), motive: '' })).toBe(false);
  });
});
