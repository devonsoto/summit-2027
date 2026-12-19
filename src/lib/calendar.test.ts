import { describe, expect, it } from 'vitest';
import { emptyData } from '../types';
import { buildDayIndex, freshStartReasons, normaliseBirthday } from './calendar';
import { addDays } from './dates';
import { makeGoal, makeMilestone, makeRace } from './testdata';

describe('freshStartReasons', () => {
  it('flags New Year, month starts and first Mondays', () => {
    expect(freshStartReasons('2027-01-01', null)).toEqual(['new-year']);
    expect(freshStartReasons('2027-01-04', null)).toEqual(['first-monday']);
    expect(freshStartReasons('2027-02-01', null)).toEqual(['month-start', 'first-monday']); // 1 Feb 2027 is a Monday
    expect(freshStartReasons('2027-03-01', null)).toEqual(['month-start', 'first-monday']);
    expect(freshStartReasons('2027-04-01', null)).toEqual(['month-start']);
    expect(freshStartReasons('2027-04-05', null)).toEqual(['first-monday']);
    expect(freshStartReasons('2027-04-12', null)).toEqual([]);
    expect(freshStartReasons('2027-04-06', null)).toEqual([]);
  });

  it('flags the birthday when one is set', () => {
    expect(freshStartReasons('2027-07-19', '07-19')).toEqual(['birthday']);
    expect(freshStartReasons('2027-07-19', null)).toEqual([]);
    expect(freshStartReasons('2027-01-01', '01-01')).toEqual(['new-year', 'birthday']);
  });

  it('has exactly 12 first-of-month and 12 first-Monday dates in 2027', () => {
    let firsts = 0;
    let mondays = 0;
    for (let d = '2027-01-01'; d <= '2027-12-31'; d = addDays(d, 1)) {
      const r = freshStartReasons(d, null);
      if (r.includes('new-year') || r.includes('month-start')) firsts++;
      if (r.includes('first-monday')) mondays++;
    }
    expect(firsts).toBe(12);
    expect(mondays).toBe(12);
  });

  it('ignores dates outside 2027 and invalid dates', () => {
    expect(freshStartReasons('2026-12-01', null)).toEqual([]);
    expect(freshStartReasons('2028-01-01', null)).toEqual([]);
    expect(freshStartReasons('oops', null)).toEqual([]);
  });
});

describe('normaliseBirthday', () => {
  it('accepts MM-DD that exists in 2027', () => {
    expect(normaliseBirthday('07-19')).toBe('07-19');
    expect(normaliseBirthday('02-29')).toBeNull();
    expect(normaliseBirthday('13-01')).toBeNull();
    expect(normaliseBirthday('7-19')).toBeNull();
    expect(normaliseBirthday(undefined)).toBeNull();
  });
});

describe('buildDayIndex', () => {
  it('groups races, deadlines, milestones and check-ins by day', () => {
    const data = {
      ...emptyData(),
      goals: [
        makeGoal({ id: 'g', title: 'Sub-5', deadline: '2027-05-01', milestones: [
          makeMilestone({ id: 'm1', date: '2027-03-01' }),
          makeMilestone({ id: 'm2', date: '' }),
        ] }),
        makeGoal({ id: 'hidden', archived: true, deadline: '2027-05-01' }),
      ],
      races: [makeRace({ id: 'r', date: '2027-05-01', priority: 'A' as const }), makeRace({ id: 'old', date: '2026-11-01' })],
      checkIns: [{ week: 1, forward: '', blockers: '', control: '', nextAction: '', completedAt: '2027-01-10' }],
    };
    const index = buildDayIndex(data);
    expect(index.get('2027-05-01')?.map((i) => i.kind)).toEqual(['race', 'deadline']);
    expect(index.get('2027-03-01')).toEqual([
      { kind: 'milestone', goalId: 'g', id: 'm1', title: 'Step', goalTitle: 'Sub-5', done: false },
    ]);
    expect(index.get('2027-01-10')).toEqual([{ kind: 'checkin', week: 1 }]);
    expect(index.has('2026-11-01')).toBe(false);
    expect(index.size).toBe(3);
  });
});
