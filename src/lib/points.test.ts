import { describe, expect, it } from 'vitest';
import { emptyData } from '../types';
import type { AppData, CheckIn } from '../types';
import { POINTS, computeElevation, percentBuilt } from './points';
import { makeGoal, makeMilestone, makeRace } from './testdata';

const checkIn = (week: number): CheckIn => ({
  week, forward: '', blockers: '', control: '', nextAction: '', completedAt: '2027-02-01',
});

describe('POINTS', () => {
  it('uses the agreed scoring', () => {
    expect(POINTS).toEqual({ milestone: 1, checkIn: 1, race: 5, goal: 10 });
  });
});

describe('percentBuilt', () => {
  it('rounds down and reserves 100 for the true summit', () => {
    expect(percentBuilt(0)).toBe(0);
    expect(percentBuilt(0.004)).toBe(0);
    expect(percentBuilt(0.339)).toBe(33);
    expect(percentBuilt(0.995)).toBe(99);
    expect(percentBuilt(0.99999)).toBe(99);
    expect(percentBuilt(69 / 70)).toBe(98);
    expect(percentBuilt(1)).toBe(100);
    expect(percentBuilt(1.2)).toBe(100);
    expect(percentBuilt(-1)).toBe(0);
    expect(percentBuilt(Number.NaN)).toBe(0);
  });
});

describe('computeElevation', () => {
  it('an empty plan still has the 52 weekly check-ins available', () => {
    const e = computeElevation(emptyData());
    expect(e.planned).toBe(52);
    expect(e.earned).toBe(0);
    expect(e.progress).toBe(0);
  });

  it('progress is 0 when nothing at all is planned', () => {
    expect(computeElevation(emptyData(), 0)).toMatchObject({ planned: 0, earned: 0, progress: 0 });
  });

  it('adds up planned and earned points', () => {
    const data: AppData = {
      ...emptyData(),
      goals: [
        makeGoal({ id: 'a', achieved: true, milestones: [makeMilestone({ id: '1', done: true }), makeMilestone({ id: '2' })] }),
        makeGoal({ id: 'b', milestones: [makeMilestone({ id: '3', done: true })] }),
      ],
      races: [makeRace({ id: 'x', status: 'finished' }), makeRace({ id: 'y' })],
      checkIns: [checkIn(1), checkIn(2), checkIn(3)],
    };
    const e = computeElevation(data);
    expect(e.planned).toBe(2 * 10 + 3 * 1 + 2 * 5 + 52);
    expect(e.earned).toBe(10 + 2 + 5 + 3);
    expect(e.progress).toBeCloseTo(20 / 85);
    expect(e).toMatchObject({ goalsAchieved: 1, goalsTotal: 2, racesFinished: 1, racesTotal: 2, milestonesDone: 2, milestonesTotal: 3, checkInsDone: 3 });
  });

  it('removes the points when something is un-completed', () => {
    const done = { ...emptyData(), goals: [makeGoal({ achieved: true, milestones: [makeMilestone({ done: true })] })] };
    const undone = { ...emptyData(), goals: [makeGoal({ achieved: false, milestones: [makeMilestone({ done: false })] })] };
    expect(computeElevation(done).earned).toBe(11);
    expect(computeElevation(undone).earned).toBe(0);
    expect(computeElevation(done).planned).toBe(computeElevation(undone).planned);
  });

  it('reaches exactly 100% when everything planned is done', () => {
    const data: AppData = {
      ...emptyData(),
      goals: [makeGoal({ achieved: true, milestones: [makeMilestone({ done: true })] })],
      races: [makeRace({ status: 'finished' })],
      checkIns: Array.from({ length: 52 }, (_, i) => checkIn(i + 1)),
    };
    const e = computeElevation(data);
    expect(e.earned).toBe(e.planned);
    expect(e.progress).toBe(1);
  });

  it('leaves out archived unfinished goals and DNS/DNF races', () => {
    const data: AppData = {
      ...emptyData(),
      goals: [
        makeGoal({ id: 'a', archived: true, milestones: [makeMilestone({ done: true })] }),
        makeGoal({ id: 'b', archived: true, achieved: true }),
      ],
      races: [makeRace({ status: 'dns-dnf' })],
    };
    const e = computeElevation(data);
    expect(e.planned).toBe(10 + 52);
    expect(e.earned).toBe(10);
    expect(e.goalsTotal).toBe(1);
    expect(e.racesTotal).toBe(0);
  });

  it('counts each week once and ignores weeks outside 1–52', () => {
    const data = { ...emptyData(), checkIns: [checkIn(1), checkIn(1), checkIn(0), checkIn(53), checkIn(1.5)] };
    expect(computeElevation(data).checkInsDone).toBe(1);
  });

  it('never reports progress above 1', () => {
    const data = { ...emptyData(), checkIns: [checkIn(1), checkIn(2)] };
    expect(computeElevation(data, 1).progress).toBe(1);
  });
});
