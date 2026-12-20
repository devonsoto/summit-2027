import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, emptyData } from '../types';
import type { AppData } from '../types';
import { COMPLETION_WINDOW, STORAGE_KEY, loadData, migrate, parseAppData, parseJson, saveData, serialise, writtenByOlderBuild } from './storage';
import type { StorageLike } from './storage';
import { makeGoal, makeMilestone, makeRace } from './testdata';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const throwingStorage: StorageLike = {
  getItem: () => { throw new Error('denied'); },
  setItem: () => { throw new Error('quota'); },
  removeItem: () => { throw new Error('denied'); },
};

const sample: AppData = {
  version: SCHEMA_VERSION,
  goals: [makeGoal({
    id: 'g1', title: 'Finish 70.3', category: 'Race/Training', goalType: 'process', confidence: 8,
    ifThens: [{ id: 'i1', situation: 'it rains', action: 'ride indoors' }],
    milestones: [makeMilestone({ id: 'm1', done: true, doneAt: '2027-02-02' })],
  })],
  races: [makeRace({ id: 'r1', goalId: 'g1', status: 'finished', finishedAt: '2027-05-01', resultTime: '5:12:00' })],
  checkIns: [{ week: 3, forward: 'a', blockers: 'b', control: 'c', nextAction: 'd', completedAt: '2027-01-24' }],
  settings: { birthday: '07-19', campsSeen: 2 },
};

describe('parseAppData', () => {
  it('round-trips exported data unchanged', () => {
    const result = parseJson(serialise(sample));
    expect(result).toEqual({ ok: true, data: sample });
  });

  it('accepts an empty plan', () => {
    expect(parseAppData(emptyData())).toEqual({ ok: true, data: emptyData() });
  });

  it.each([
    ['null', null], ['an array', []], ['a string', 'hello'], ['a number', 4],
    ['missing lists', { version: 1 }],
    ['goals not a list', { version: 1, goals: {}, races: [], checkIns: [] }],
    ['a newer schema', { ...emptyData(), version: SCHEMA_VERSION + 1 }],
    ['a bad version', { ...emptyData(), version: 'one' }],
    ['goal without title', { ...emptyData(), goals: [{ id: 'x', deadline: '2027-01-01' }] }],
    ['goal without id', { ...emptyData(), goals: [{ title: 'x', deadline: '2027-01-01' }] }],
    ['goal with bad deadline', { ...emptyData(), goals: [{ id: 'x', title: 'x', deadline: '2027-02-30' }] }],
    ['duplicate goal ids', { ...emptyData(), goals: [makeGoal(), makeGoal()] }],
    ['goal deadline outside 2027', { ...emptyData(), goals: [makeGoal({ deadline: '2028-01-01' })] }],
    ['race dated outside 2027', { ...emptyData(), races: [makeRace({ date: '2026-12-31' })] }],
    ['race without date', { ...emptyData(), races: [{ id: 'r', name: 'R' }] }],
    ['duplicate race ids', { ...emptyData(), races: [makeRace(), makeRace()] }],
    ['check-in week 0', { ...emptyData(), checkIns: [{ week: 0, completedAt: '2027-01-05' }] }],
    ['check-in week 53', { ...emptyData(), checkIns: [{ week: 53, completedAt: '2027-01-05' }] }],
    ['check-in without date', { ...emptyData(), checkIns: [{ week: 2 }] }],
  ])('rejects %s', (_label, input) => {
    const result = parseAppData(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.length).toBeGreaterThan(10);
  });

  it('fills defaults, drops unknown fields and coerces bad optional values', () => {
    const result = parseAppData({
      goals: [{
        id: 'g', title: '  Run  ', deadline: '2027-09-01', category: 'Nonsense', goalType: 7, confidence: 14.6,
        achieved: 'yes', evil: '<script>', milestones: [{ id: 'm', title: 3, date: 'soon', done: true, doneAt: 'x' }, { nope: 1 }, 5],
        ifThens: 'none',
      }],
      races: [{ id: 'r', name: 'Race', date: '2027-05-05', type: 'Curling', priority: 'Z', status: 'won', goalId: 'missing' }],
      checkIns: [],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const goal = result.data.goals[0]!;
    expect(goal).toMatchObject({
      title: 'Run', category: 'Other', goalType: '', confidence: 10, achieved: false, achievedAt: null,
      archived: false, ifThens: [], createdAt: '2027-09-01',
    });
    expect(goal).not.toHaveProperty('evil');
    expect(goal.milestones).toHaveLength(2); // the object without an id is kept; the bare number is dropped
    expect(goal.milestones[0]).toEqual({ id: 'm', title: '', date: '', done: true, doneAt: '2027-09-01' }); // no usable date: falls back to the deadline
    expect(goal.milestones[1]?.id.length).toBeGreaterThan(8);
    expect(result.data.races[0]).toMatchObject({ type: 'Other', priority: 'B', status: 'planned', goalId: null });
    expect(result.data.version).toBe(SCHEMA_VERSION);
    expect(result.data.settings).toEqual({ birthday: null, campsSeen: 0 });
  });

  it('keeps the last check-in when a week appears twice and sorts by week', () => {
    const c = (week: number, forward: string) => ({ week, forward, completedAt: '2027-03-01' });
    const result = parseAppData({ ...emptyData(), checkIns: [c(5, 'first'), c(2, 'x'), c(5, 'second')] });
    expect(result.ok && result.data.checkIns.map((x) => [x.week, x.forward])).toEqual([[2, 'x'], [5, 'second']]);
  });

  it('gives milestones and if-then plans with a missing or repeated id a fresh id instead of dropping them', () => {
    const result = parseAppData({
      ...emptyData(),
      goals: [{
        ...makeGoal(),
        milestones: [{ title: 'No id' }, { id: 'same', title: 'A' }, { id: 'same', title: 'B' }],
        ifThens: [{ situation: 'it rains', action: 'ride indoors' }, { id: '', situation: 'x', action: 'y' }],
      }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const goal = result.data.goals[0]!;
    expect(goal.milestones.map((m) => m.title)).toEqual(['No id', 'A', 'B']);
    expect(new Set(goal.milestones.map((m) => m.id)).size).toBe(3);
    expect(goal.milestones[1]?.id).toBe('same');
    expect(goal.ifThens.map((p) => p.situation)).toEqual(['it rains', 'x']);
    expect(new Set(goal.ifThens.map((p) => p.id)).size).toBe(2);
    expect(goal.ifThens.every((p) => p.id.length > 0)).toBe(true);
  });

  it('keeps a milestone dated outside 2027 but removes its date', () => {
    const result = parseAppData({
      ...emptyData(),
      goals: [makeGoal({ milestones: [makeMilestone({ id: 'a', date: '2026-12-20' }), makeMilestone({ id: 'b', date: '2027-12-31' })] })],
    });
    expect(result.ok && result.data.goals[0]?.milestones.map((m) => m.date)).toEqual(['', '2027-12-31']);
  });

  it('keeps honest completion dates just outside 2027 and replaces impossible ones with the planned date', () => {
    expect(COMPLETION_WINDOW).toEqual({ from: '2026-01-01', to: '2028-12-31' });
    const result = parseAppData({
      ...emptyData(),
      goals: [
        makeGoal({
          id: 'a', deadline: '2027-06-30', achieved: true, achievedAt: '2031-01-01',
          milestones: [
            makeMilestone({ id: 'early', date: '2027-02-01', done: true, doneAt: '2026-12-18' }), // ticked before the year: kept
            makeMilestone({ id: 'absurd', date: '2027-03-01', done: true, doneAt: '1999-05-05' }), // not possible: planned date
            makeMilestone({ id: 'undated', date: '', done: true, doneAt: '2040-01-01' }), // not possible, no date: deadline
          ],
        }),
      ],
      races: [
        makeRace({ id: 'r1', date: '2027-05-01', status: 'finished', finishedAt: '2025-12-31' }),
        makeRace({ id: 'r2', date: '2027-05-02', status: 'finished', finishedAt: '2027-04-30' }),
      ],
      checkIns: [
        { week: 52, forward: 'x', completedAt: '2028-01-02' }, // the last day of week 52: kept
        { week: 3, forward: 'x', completedAt: '2019-01-01' }, // not possible: end of week 3
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const goal = result.data.goals[0]!;
    expect(goal.achievedAt).toBe('2027-06-30');
    expect(goal.milestones.map((m) => m.doneAt)).toEqual(['2026-12-18', '2027-03-01', '2027-06-30']);
    expect(result.data.races.map((r) => r.finishedAt)).toEqual(['2027-05-01', '2027-04-30']);
    expect(result.data.checkIns.map((c) => [c.week, c.completedAt])).toEqual([[3, '2027-01-24'], [52, '2028-01-02']]);
  });

  it('sanity-checks campsSeen: unknown camps are ignored and it is never below the camp already reached', () => {
    const weeks = (n: number) => Array.from({ length: n }, (_, i) => ({ week: i + 1, forward: 'x', completedAt: '2027-06-01' }));
    const seen = (campsSeen: unknown, checkIns: unknown[] = []) => {
      const result = parseAppData({ ...emptyData(), checkIns, settings: { birthday: null, campsSeen } });
      return result.ok ? result.data.settings.campsSeen : 'error';
    };
    expect(seen(2)).toBe(2); // a real camp, plan since grew: trusted
    expect(seen(99)).toBe(0);
    expect(seen(-1)).toBe(0);
    expect(seen(2.5)).toBe(0);
    expect(seen('3')).toBe(0);
    expect(seen(undefined)).toBe(0);
    expect(seen(0, weeks(30))).toBe(2); // 30 of 52 is past High Camp: not announced late
    expect(seen(99, weeks(52))).toBe(4);
    expect(seen(4, weeks(1))).toBe(4);
  });

  it('ignores a view angle inside the plan: the angle is kept under its own key, not in the plan', () => {
    for (const view of [{ yaw: 1.5, pitch: 0.4 }, 'left', null, { yaw: Number.NaN }]) {
      const result = parseAppData({ ...emptyData(), settings: { birthday: null, campsSeen: 0, view } });
      expect(result.ok && result.data.settings).toEqual({ birthday: null, campsSeen: 0 });
    }
  });

  it('keeps a race\'s mental plan when it is usable, and loads races without one unchanged', () => {
    const plan = { 'when-it-hurts': 'If my legs go at 15k, then I count to 100.', 'race-morning': 'Coffee, warm-up, three breaths' };
    const withPlan = { ...emptyData(), races: [{ ...makeRace(), mentalPlan: { ...plan, bogus: 'x', during: '   ', after: 3 } }] };
    const result = parseAppData(withPlan);
    expect(result.ok && result.data.races[0]?.mentalPlan).toEqual(plan);
    const plain = parseAppData({ ...emptyData(), races: [makeRace()] });
    expect(plain.ok && 'mentalPlan' in plain.data.races[0]!).toBe(false);
    const junk = parseAppData({ ...emptyData(), races: [{ ...makeRace(), mentalPlan: 'be brave' }] });
    expect(junk.ok && 'mentalPlan' in junk.data.races[0]!).toBe(false);
    if (result.ok) expect(parseJson(serialise(result.data))).toEqual({ ok: true, data: result.data });
  });

  it('clears a done-date on a milestone that is not done', () => {
    const result = parseAppData({ ...emptyData(), goals: [makeGoal({ milestones: [makeMilestone({ done: false, doneAt: '2027-01-01' })] })] });
    expect(result.ok && result.data.goals[0]?.milestones[0]?.doneAt).toBeNull();
  });
});

describe('migrate', () => {
  it('treats data without a version as version 1 and brings it to the current schema', () => {
    const result = migrate({ goals: [], races: [], checkIns: [] });
    expect(result.ok && result.raw.version).toBe(SCHEMA_VERSION);
  });

  it('loads a version 1 backup: completed items without a date fall back to their planned date', () => {
    const v1 = {
      version: 1,
      goals: [
        {
          id: 'g1', title: 'Old goal', target: '', deadline: '2027-06-30', category: 'Health', why: '', goalType: '',
          control: '', bestOutcome: '', obstacle: '', ifThens: [], confidence: null, achieved: true, achievedAt: null,
          archived: false, createdAt: '2026-12-18',
          milestones: [
            { id: 'm1', title: 'Dated, done, no done-date', date: '2027-03-01', done: true, doneAt: null },
            { id: 'm2', title: 'Undated, done, no done-date', date: '', done: true },
            { id: 'm3', title: 'Has its own done-date', date: '2027-04-01', done: true, doneAt: '2027-03-20' },
            { id: 'm4', title: 'Open', date: '2027-05-01', done: false, doneAt: null },
          ],
        },
      ],
      races: [
        { id: 'r1', name: 'Finished in v1', date: '2027-04-10', type: 'Running', distance: '', location: '', priority: 'A', goalTime: '', goalId: 'g1', status: 'finished', resultTime: '45:00', notes: '' },
        { id: 'r2', name: 'Planned in v1', date: '2027-09-10', type: 'Hyrox', distance: '', location: '', priority: 'B', goalTime: '', goalId: null, status: 'planned', resultTime: '', notes: '' },
      ],
      checkIns: [{ week: 2, forward: 'a', blockers: '', control: '', nextAction: '', completedAt: '2027-01-17' }],
      settings: { birthday: '07-19' },
    };
    const result = parseAppData(v1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { data } = result;
    expect(data.version).toBe(SCHEMA_VERSION);
    expect(data.goals[0]?.achievedAt).toBe('2027-06-30');
    expect(data.goals[0]?.milestones.map((m) => m.doneAt)).toEqual(['2027-03-01', '2027-06-30', '2027-03-20', null]);
    expect(data.goals[0]).toMatchObject({ motive: '', notControl: '' });
    expect(data.races.map((r) => r.finishedAt)).toEqual(['2027-04-10', null]);
    expect(data.races[0]?.goalId).toBe('g1');
    expect(data.checkIns).toHaveLength(1);
    expect(data.settings).toEqual({ birthday: '07-19', campsSeen: 1 }); // 19 of 76 points is exactly Base Camp, so it is not announced late
    // And it survives a save / load round trip unchanged.
    expect(parseJson(serialise(data))).toEqual({ ok: true, data });
  });

  it('a version 2 file missing a finish date is repaired the same way', () => {
    const result = parseAppData({ ...emptyData(), races: [{ ...makeRace({ status: 'finished' }), finishedAt: undefined }] });
    expect(result.ok && result.data.races[0]?.finishedAt).toBe('2027-05-01');
  });
  it('refuses fractional or negative versions', () => {
    expect(migrate({ version: 0.5 }).ok).toBe(false);
    expect(migrate({ version: -1 }).ok).toBe(false);
  });
});

describe('parseJson', () => {
  it('reports invalid JSON without throwing', () => {
    expect(parseJson('{nope')).toEqual({ ok: false, error: 'This file is not valid JSON.' });
  });
});

describe('loadData / saveData', () => {
  it('starts empty when nothing is stored', () => {
    expect(loadData(memoryStorage())).toEqual({ data: emptyData(), warning: null });
  });

  it('saves and loads', () => {
    const storage = memoryStorage();
    expect(saveData(sample, storage)).toBe(true);
    expect(loadData(storage)).toEqual({ data: sample, warning: null });
  });

  it('keeps a copy of unreadable data instead of silently losing it', () => {
    const storage = memoryStorage({ [STORAGE_KEY]: '{broken' });
    const result = loadData(storage);
    expect(result.data).toEqual(emptyData());
    expect(result.warning).toContain('could not be read');
    expect(storage.map.get(`${STORAGE_KEY}:unreadable`)).toBe('{broken');
  });

  it('survives storage that throws or is missing', () => {
    expect(loadData(throwingStorage).data).toEqual(emptyData());
    expect(loadData(throwingStorage).warning).not.toBeNull();
    expect(saveData(sample, throwingStorage)).toBe(false);
    expect(loadData(null).data).toEqual(emptyData());
    expect(saveData(sample, null)).toBe(false);
  });
});

describe('schema 3', () => {
  it('is the current version', () => {
    expect(SCHEMA_VERSION).toBe(3);
  });

  it('loads a version 2 plan unchanged apart from the version number, mental plans included', () => {
    const v2 = {
      version: 2,
      goals: [],
      races: [{
        id: 'r1', name: 'IRONMAN 70.3 Boulder', date: '2027-06-12', type: 'Triathlon', distance: '70.3', location: 'Boulder', priority: 'A',
        goalTime: '', goalId: null, status: 'planned', resultTime: '', notes: '', finishedAt: null,
        mentalPlan: { 'when-it-hurts': 'Relax the face, next aid station' },
      }],
      checkIns: [],
      settings: { birthday: null, campsSeen: 0 },
    };
    const result = parseAppData(v2);
    expect(result.ok).toBe(true);
    const data = (result as { ok: true; data: AppData }).data;
    expect(data.version).toBe(3);
    expect(data.races[0]?.mentalPlan?.['when-it-hurts']).toBe('Relax the face, next aid station');
  });

  it('refuses a version 4 plan without touching it', () => {
    const v4 = { version: 4, goals: [], races: [], checkIns: [], settings: { birthday: null, campsSeen: 0 } };
    const result = migrate(v4);
    expect(result.ok).toBe(false);
  });
});

describe('writtenByOlderBuild', () => {
  it('flags plan text saved with an older schema number', () => {
    expect(writtenByOlderBuild(JSON.stringify({ ...emptyData(), version: 2 }))).toBe(true);
    expect(writtenByOlderBuild(JSON.stringify({ ...emptyData(), version: 1 }))).toBe(true);
  });
  it('does not flag this build, newer builds, or text that is not a plan', () => {
    expect(writtenByOlderBuild(serialise(emptyData()))).toBe(false);
    expect(writtenByOlderBuild(JSON.stringify({ ...emptyData(), version: SCHEMA_VERSION + 1 }))).toBe(false);
    for (const text of ['', 'not json', 'null', '[]', '2', '{"version":"2"}', '{"version":2.5}', '{}']) {
      expect(writtenByOlderBuild(text)).toBe(false);
    }
  });
});
