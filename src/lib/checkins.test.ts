import { describe, expect, it } from 'vitest';
import { checkInWindow, currentStreak, goalsWithoutProgress, longestStreak } from './checkins';
import { makeGoal, makeMilestone } from './testdata';

const weeks = (...n: number[]) => new Set(n);

describe('checkInWindow', () => {
  it('is closed before Monday 4 January 2027', () => {
    expect(checkInWindow('2026-12-18')).toEqual({ currentWeek: null, openThrough: 0 });
    expect(checkInWindow('2027-01-03')).toEqual({ currentWeek: null, openThrough: 0 });
  });
  it('tracks the current ISO week during the year', () => {
    expect(checkInWindow('2027-01-04')).toEqual({ currentWeek: 1, openThrough: 1 });
    expect(checkInWindow('2027-06-16')).toEqual({ currentWeek: 24, openThrough: 24 });
    expect(checkInWindow('2028-01-02')).toEqual({ currentWeek: 52, openThrough: 52 });
  });
  it('leaves all 52 weeks open after the year', () => {
    expect(checkInWindow('2028-01-03')).toEqual({ currentWeek: null, openThrough: 52 });
  });
});

describe('currentStreak', () => {
  it('is 0 before the year starts or with no check-ins', () => {
    expect(currentStreak(weeks(1, 2), '2026-12-18')).toBe(0);
    expect(currentStreak(weeks(), '2027-03-01')).toBe(0);
  });
  it('counts back from the current week', () => {
    // 2027-02-01 is in week 5
    expect(currentStreak(weeks(3, 4, 5), '2027-02-01')).toBe(3);
    expect(currentStreak(weeks(1, 3, 4, 5), '2027-02-01')).toBe(3);
  });
  it('does not break while the current week is still open', () => {
    expect(currentStreak(weeks(2, 3, 4), '2027-02-01')).toBe(3);
  });
  it('breaks after a fully missed week', () => {
    expect(currentStreak(weeks(1, 2, 3), '2027-02-01')).toBe(0);
  });
  it('keeps the final streak after the year ends', () => {
    expect(currentStreak(weeks(50, 51, 52), '2028-02-01')).toBe(3);
  });
});

describe('longestStreak', () => {
  it('finds the longest run', () => {
    expect(longestStreak(weeks())).toBe(0);
    expect(longestStreak(weeks(1, 2, 4, 5, 6, 9))).toBe(3);
    expect(longestStreak(new Set(Array.from({ length: 52 }, (_, i) => i + 1)))).toBe(52);
  });
});

describe('goalsWithoutProgress', () => {
  it('lists active goals with no milestone ticked off in that week', () => {
    const goals = [
      makeGoal({ id: 'moved', milestones: [makeMilestone({ done: true, doneAt: '2027-01-06' })] }),
      makeGoal({ id: 'earlier', milestones: [makeMilestone({ done: true, doneAt: '2026-12-30' })] }),
      makeGoal({ id: 'none' }),
      makeGoal({ id: 'achieved', achieved: true }),
      makeGoal({ id: 'archived', archived: true }),
    ];
    expect(goalsWithoutProgress(goals, 1).map((g) => g.id)).toEqual(['earlier', 'none']);
  });
});
