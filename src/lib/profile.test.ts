import { describe, expect, it } from 'vitest';
import { emptyData } from '../types';
import type { AppData, CheckIn } from '../types';
import { computeElevation } from './points';
import {
  buildProfile, clampTo2027, cumulative, dayOfYear, describeProfile, earnedEvents, paceGap, plannedEvents, valueOn,
} from './profile';
import { makeGoal, makeMilestone, makeRace } from './testdata';

const checkIn = (week: number, completedAt: string): CheckIn => ({ week, forward: 'x', blockers: '', control: '', nextAction: '', completedAt });

const sample: AppData = {
  ...emptyData(),
  goals: [
    makeGoal({
      id: 'a', deadline: '2027-06-30', achieved: true, achievedAt: '2027-06-20',
      milestones: [
        makeMilestone({ id: 'm1', date: '2027-02-01', done: true, doneAt: '2027-02-03' }),
        makeMilestone({ id: 'm2', date: '', done: false }),
      ],
    }),
    makeGoal({ id: 'gone', archived: true, milestones: [makeMilestone({ id: 'm3', done: true, doneAt: '2027-01-05' })] }),
  ],
  races: [
    makeRace({ id: 'r1', date: '2027-05-01', status: 'finished', finishedAt: '2027-05-01' }),
    makeRace({ id: 'r2', date: '2027-09-01' }),
    makeRace({ id: 'r3', date: '2027-10-01', status: 'dns-dnf' }),
  ],
  checkIns: [checkIn(1, '2027-01-10'), checkIn(2, '2027-01-17'), checkIn(3, '2027-02-20')],
};

describe('cumulative / valueOn', () => {
  it('starts at zero on 1 January and steps on each event date', () => {
    const steps = cumulative([{ date: '2027-03-01', points: 5 }, { date: '2027-02-01', points: 1 }, { date: '2027-03-01', points: 10 }]);
    expect(steps).toEqual([{ date: '2027-01-01', value: 0 }, { date: '2027-02-01', value: 1 }, { date: '2027-03-01', value: 16 }]);
    expect(valueOn(steps, '2027-01-31')).toBe(0);
    expect(valueOn(steps, '2027-02-01')).toBe(1);
    expect(valueOn(steps, '2027-02-28')).toBe(1);
    expect(valueOn(steps, '2027-12-31')).toBe(16);
  });

  it('does not add a zero step when something lands on 1 January', () => {
    expect(cumulative([{ date: '2027-01-01', points: 1 }])).toEqual([{ date: '2027-01-01', value: 1 }]);
    expect(cumulative([])).toEqual([{ date: '2027-01-01', value: 0 }]);
  });
});

describe('clampTo2027 / dayOfYear', () => {
  it('holds dates inside the year', () => {
    expect(clampTo2027('2026-12-18')).toBe('2027-01-01');
    expect(clampTo2027('2028-01-02')).toBe('2027-12-31');
    expect(clampTo2027('2027-07-04')).toBe('2027-07-04');
    expect(dayOfYear('2027-01-01')).toBe(0);
    expect(dayOfYear('2027-12-31')).toBe(364);
    expect(dayOfYear('2026-06-01')).toBe(0);
  });
});

describe('plannedEvents / earnedEvents', () => {
  it('totals match the elevation score exactly', () => {
    const elevation = computeElevation(sample);
    expect(plannedEvents(sample).reduce((n, e) => n + e.points, 0)).toBe(elevation.planned);
    expect(earnedEvents(sample).reduce((n, e) => n + e.points, 0)).toBe(elevation.earned);
  });

  it('plans an undated milestone for its goal deadline and one check-in per week', () => {
    const events = plannedEvents(sample);
    expect(events.filter((e) => e.date === '2027-06-30').map((e) => e.points).sort()).toEqual([1, 10]);
    expect(events.filter((e) => e.points === 1 && e.date === '2027-01-10')).toHaveLength(1); // week 1 ends Sun 10 Jan
    expect(events.filter((e) => e.date === '2027-12-31')).toHaveLength(1); // week 52 ends in 2028: held at 31 Dec
    expect(events.some((e) => e.date === '2027-10-01')).toBe(false); // DNS/DNF race is out of the plan
  });

  it('dates earned points by completion and leaves out archived unfinished goals', () => {
    const events = earnedEvents(sample);
    expect(events).toContainEqual({ date: '2027-06-20', points: 10 });
    expect(events).toContainEqual({ date: '2027-02-03', points: 1 });
    expect(events).toContainEqual({ date: '2027-05-01', points: 5 });
    expect(events).toContainEqual({ date: '2027-02-20', points: 1 }); // late check-in counts on the day it was written
    expect(events.some((e) => e.date === '2027-01-05')).toBe(false);
  });

  it('falls back to the planned date when a completed item has no date', () => {
    const data: AppData = {
      ...emptyData(),
      goals: [makeGoal({ deadline: '2027-04-01', achieved: true, achievedAt: null, milestones: [makeMilestone({ date: '', done: true, doneAt: null })] })],
      races: [makeRace({ date: '2027-03-03', status: 'finished', finishedAt: null })],
    };
    expect(earnedEvents(data).map((e) => e.date).sort()).toEqual(['2027-03-03', '2027-04-01', '2027-04-01']);
  });
});

describe('buildProfile', () => {
  it('mid-year: earned series stops today, later weeks have no earned value', () => {
    const profile = buildProfile(sample, '2027-07-15');
    expect(profile.totalPlanned).toBe(computeElevation(sample).planned);
    expect(profile.totalEarned).toBe(19);
    expect(profile.earnedThrough).toBe('2027-07-15');
    expect(profile.earned.at(-1)).toEqual({ date: '2027-07-15', value: 19 });
    expect(profile.planned.at(-1)?.value).toBe(profile.totalPlanned);
    expect(profile.weeks).toHaveLength(52);
    expect(profile.weeks[0]).toEqual({ week: 1, start: '2027-01-04', end: '2027-01-10', planned: 1, earned: 1, asOf: '2027-01-10', plannedAsOf: 1, gap: 0 });
    expect(profile.weeks[27]).toMatchObject({ week: 28, earned: 19 }); // week 28 contains 15 July
    expect(profile.weeks[28]?.earned).toBeNull();
    expect(profile.weeks[51]).toMatchObject({ end: '2027-12-31', planned: profile.totalPlanned });
    expect(profile.months.map((m) => m.earned)).toEqual([2, 4, 4, 4, 9, 19, 19, null, null, null, null, null]);
    expect(profile.months[11]?.planned).toBe(profile.totalPlanned);
  });

  it('both series never decrease', () => {
    const profile = buildProfile(sample, '2027-12-31');
    for (const series of [profile.planned, profile.earned]) {
      for (let i = 1; i < series.length; i++) {
        expect(series[i]!.value).toBeGreaterThanOrEqual(series[i - 1]!.value);
        expect(series[i]!.date > series[i - 1]!.date).toBe(true);
      }
    }
    expect(profile.earned.at(-1)?.value).toBe(profile.totalEarned);
  });

  it('before 2027: no earned series unless something is already done', () => {
    const empty = buildProfile(emptyData(), '2026-12-18');
    expect(empty.earned).toEqual([]);
    expect(empty.earnedThrough).toBeNull();
    expect(empty.onlyCheckIns).toBe(true);
    expect(empty.totalPlanned).toBe(52);
    expect(empty.weeks.every((w) => w.earned === null)).toBe(true);

    const early: AppData = { ...emptyData(), goals: [makeGoal({ milestones: [makeMilestone({ done: true, doneAt: '2026-12-10' })] })] };
    const profile = buildProfile(early, '2026-12-18');
    expect(profile.earnedThrough).toBe('2027-01-01');
    expect(profile.earned).toEqual([{ date: '2027-01-01', value: 1 }]);
    expect(profile.onlyCheckIns).toBe(false);
  });

  it('after 2027: the earned series runs to 31 December', () => {
    expect(buildProfile(sample, '2028-03-01').earnedThrough).toBe('2027-12-31');
  });

  it('extends to a completion dated after today rather than hiding it', () => {
    const profile = buildProfile(sample, '2027-03-01');
    expect(profile.earnedThrough).toBe('2027-06-20');
    expect(profile.earned.at(-1)?.value).toBe(19);
  });

  it('lists race and deadline markers in date order, without DNS/DNF or archived items', () => {
    const profile = buildProfile(sample, '2027-07-15');
    expect(profile.markers.map((m) => [m.kind, m.date, m.done])).toEqual([
      ['race', '2027-05-01', true], ['deadline', '2027-06-30', true], ['race', '2027-09-01', false],
    ]);
  });
});

describe('one comparison everywhere: earned against the plan as of that day', () => {
  it('the week containing today reports the same gap as the chart summary, on every day of that week', () => {
    // Week 28 is Mon 12 – Sun 18 July; the plan steps up on Sunday (check-in) so "end of week" and "today" differ.
    for (const today of ['2027-07-12', '2027-07-15', '2027-07-17', '2027-07-18']) {
      const profile = buildProfile(sample, today);
      const current = profile.weeks.find((w) => w.asOf === today);
      expect(current?.week).toBe(28);
      expect(current?.gap).toBe(paceGap(profile));
      expect(current?.plannedAsOf).toBe(valueOn(profile.planned, today));
      const words = current!.gap! === 0 ? 'level with the plan' : `${Math.abs(current!.gap!)} ${current!.gap! > 0 ? 'ahead of' : 'behind'} the plan`;
      expect(describeProfile(profile)).toContain(words);
    }
    const midweek = buildProfile(sample, '2027-07-15').weeks[27]!;
    expect(midweek.planned - midweek.plannedAsOf!).toBe(1); // the week's own check-in is not due until Sunday
  });

  it('finished weeks compare at the end of the week; future weeks have no comparison', () => {
    const profile = buildProfile(sample, '2027-07-15');
    expect(profile.weeks[0]).toMatchObject({ asOf: '2027-01-10', gap: 0 });
    expect(profile.weeks[10]).toMatchObject({ asOf: profile.weeks[10]!.end, gap: profile.weeks[10]!.earned! - profile.weeks[10]!.planned });
    expect(profile.weeks[28]).toMatchObject({ asOf: null, plannedAsOf: null, gap: null });
    expect(paceGap(buildProfile(emptyData(), '2026-12-18'))).toBeNull();
  });
});

describe('describeProfile', () => {
  it('says how the earned total compares with the plan to date', () => {
    expect(describeProfile(buildProfile(emptyData(), '2026-12-18'))).toContain('starts in January 2027');
    const text = describeProfile(buildProfile(sample, '2027-07-15'));
    expect(text).toContain('19 of ');
    expect(text).toMatch(/behind the plan|ahead of the plan|level with the plan/);
  });
});
