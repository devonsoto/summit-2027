import { describe, expect, it } from 'vitest';
import { emptyData } from '../types';
import { computeElevation } from './points';
import { initialState, reducer } from './reducer';
import type { Action, State } from './reducer';
import { makeGoal, makeMilestone, makeRace } from './testdata';

const run = (state: State, ...actions: Action[]): State => actions.reduce(reducer, state);
const start = () => initialState(emptyData());
const T = '2027-03-10';

describe('goals', () => {
  it('adds, updates and deletes', () => {
    let s = run(start(), { type: 'goal/add', goal: makeGoal() });
    expect(s.data.goals).toHaveLength(1);
    s = run(s, { type: 'goal/add', goal: makeGoal() });
    expect(s.data.goals).toHaveLength(1); // same id is not added twice
    s = run(s, { type: 'goal/update', id: 'g1', patch: { title: 'New', archived: true } });
    expect(s.data.goals[0]).toMatchObject({ title: 'New', archived: true });
    s = run(s, { type: 'goal/delete', id: 'g1' });
    expect(s.data.goals).toHaveLength(0);
  });

  it('achieving a goal earns 10, celebrates once, and un-achieving takes the points back', () => {
    let s = run(start(), { type: 'goal/add', goal: makeGoal({ title: 'Sub-5' }) });
    s = run(s, { type: 'goal/setAchieved', id: 'g1', achieved: true, today: T });
    expect(s.data.goals[0]).toMatchObject({ achieved: true, achievedAt: T });
    expect(s.celebration).toEqual({ seq: 1, kind: 'goal', title: 'Sub-5', points: 10 });
    expect(computeElevation(s.data).earned).toBe(10);

    const again = run(s, { type: 'goal/setAchieved', id: 'g1', achieved: true, today: T });
    expect(again).toBe(s); // no second celebration

    s = run(s, { type: 'goal/setAchieved', id: 'g1', achieved: false, today: T });
    expect(s.data.goals[0]).toMatchObject({ achieved: false, achievedAt: null });
    expect(s.celebration?.seq).toBe(1);
    expect(computeElevation(s.data).earned).toBe(0);

    s = run(s, { type: 'goal/setAchieved', id: 'g1', achieved: true, today: T });
    expect(s.celebration?.seq).toBe(2);
  });

  it('ignores unknown ids', () => {
    const s = start();
    expect(run(s, { type: 'goal/setAchieved', id: 'nope', achieved: true, today: T })).toBe(s);
  });

  it('deleting a goal unlinks its races', () => {
    const s = run(start(),
      { type: 'goal/add', goal: makeGoal() },
      { type: 'race/add', race: makeRace({ goalId: 'g1' }), today: T },
      { type: 'goal/delete', id: 'g1' });
    expect(s.data.races[0]?.goalId).toBeNull();
  });
});

describe('milestones', () => {
  it('adds, edits, ticks, unticks and deletes', () => {
    let s = run(start(),
      { type: 'goal/add', goal: makeGoal() },
      { type: 'milestone/add', goalId: 'g1', milestone: makeMilestone() },
      { type: 'milestone/update', goalId: 'g1', id: 'm1', patch: { title: 'Brick session', date: '2027-04-01' } });
    expect(s.data.goals[0]?.milestones[0]).toMatchObject({ title: 'Brick session', date: '2027-04-01', done: false });

    s = run(s, { type: 'milestone/setDone', goalId: 'g1', id: 'm1', done: true, today: T });
    expect(s.data.goals[0]?.milestones[0]).toMatchObject({ done: true, doneAt: T });
    expect(computeElevation(s.data).earned).toBe(1);
    expect(s.celebration).toBeNull();

    s = run(s, { type: 'milestone/setDone', goalId: 'g1', id: 'm1', done: false, today: T });
    expect(s.data.goals[0]?.milestones[0]).toMatchObject({ done: false, doneAt: null });
    expect(computeElevation(s.data).earned).toBe(0);

    s = run(s, { type: 'milestone/delete', goalId: 'g1', id: 'm1' });
    expect(s.data.goals[0]?.milestones).toEqual([]);
  });

  it('keeps the original done date when ticked twice', () => {
    const s = run(start(),
      { type: 'goal/add', goal: makeGoal({ milestones: [makeMilestone()] }) },
      { type: 'milestone/setDone', goalId: 'g1', id: 'm1', done: true, today: '2027-01-05' },
      { type: 'milestone/setDone', goalId: 'g1', id: 'm1', done: true, today: '2027-02-05' });
    expect(s.data.goals[0]?.milestones[0]?.doneAt).toBe('2027-01-05');
  });
});

describe('races', () => {
  it('finishing a race earns 5 and celebrates; editing a finished race does not celebrate again', () => {
    let s = run(start(), { type: 'race/add', race: makeRace({ name: 'Boulder 70.3' }), today: T });
    expect(s.celebration).toBeNull();
    s = run(s, { type: 'race/update', id: 'r1', patch: { status: 'finished', resultTime: '5:10' }, today: T });
    expect(s.celebration).toEqual({ seq: 1, kind: 'race', title: 'Boulder 70.3', points: 5 });
    expect(computeElevation(s.data).earned).toBe(5);
    s = run(s, { type: 'race/update', id: 'r1', patch: { notes: 'windy' }, today: T });
    expect(s.celebration?.seq).toBe(1);
    s = run(s, { type: 'race/update', id: 'r1', patch: { status: 'planned' }, today: T });
    expect(computeElevation(s.data).earned).toBe(0);
    s = run(s, { type: 'race/delete', id: 'r1' });
    expect(s.data.races).toEqual([]);
  });

  it('adding an already-finished race celebrates', () => {
    const s = run(start(), { type: 'race/add', race: makeRace({ status: 'finished' }), today: T });
    expect(s.celebration?.kind).toBe('race');
  });

  it('ignores updates to unknown races', () => {
    const s = start();
    expect(run(s, { type: 'race/update', id: 'zzz', patch: { status: 'finished' }, today: T })).toBe(s);
  });
});

describe('finish dates', () => {
  it('dates a finish on race day, or on the day it was marked if that comes first', () => {
    let s = run(start(), { type: 'race/add', race: makeRace({ date: '2027-05-01' }), today: T });
    expect(s.data.races[0]?.finishedAt).toBeNull();
    s = run(s, { type: 'race/update', id: 'r1', patch: { status: 'finished' }, today: '2027-05-09' });
    expect(s.data.races[0]?.finishedAt).toBe('2027-05-01');
    s = run(s, { type: 'race/update', id: 'r1', patch: { notes: 'edited later' }, today: '2027-08-01' });
    expect(s.data.races[0]?.finishedAt).toBe('2027-05-01');
    s = run(s, { type: 'race/update', id: 'r1', patch: { status: 'dns-dnf' }, today: '2027-08-01' });
    expect(s.data.races[0]?.finishedAt).toBeNull();
    s = run(s, { type: 'race/update', id: 'r1', patch: { status: 'finished' }, today: '2027-03-10' });
    expect(s.data.races[0]?.finishedAt).toBe('2027-03-10'); // marked before race day
  });

  it('dates a race that is added already finished', () => {
    const s = run(start(), { type: 'race/add', race: makeRace({ status: 'finished', date: '2027-02-01' }), today: T });
    expect(s.data.races[0]?.finishedAt).toBe('2027-02-01');
  });
});

describe('camps', () => {
  const checkIn = (week: number) => ({ week, forward: 'x', blockers: '', control: '', nextAction: '', completedAt: T });
  const upTo = (n: number): Action[] => Array.from({ length: n }, (_, i) => ({ type: 'checkin/save', checkIn: checkIn(i + 1) }));

  it('announces a camp once, when it is first reached', () => {
    let s = run(start(), ...upTo(12));
    expect(s.campReached).toBeNull();
    expect(s.data.settings.campsSeen).toBe(0);
    s = run(s, { type: 'checkin/save', checkIn: checkIn(13) }); // 13 / 52 = 25%
    expect(s.campReached).toEqual({ seq: 1, index: 1 });
    expect(s.data.settings.campsSeen).toBe(1);

    // Dropping below and climbing back does not announce it again.
    s = run(s, { type: 'checkin/delete', week: 13 });
    s = run(s, { type: 'checkin/save', checkIn: checkIn(13) });
    expect(s.campReached).toEqual({ seq: 1, index: 1 });
  });

  it('announces only the highest camp when one step passes several', () => {
    const s = run(start(), { type: 'data/replace', data: { ...emptyData(), checkIns: Array.from({ length: 52 }, (_, i) => checkIn(i + 1)), goals: [makeGoal()] } },
      { type: 'goal/setAchieved', id: 'g1', achieved: true, today: T });
    expect(s.campReached).toEqual({ seq: 1, index: 4 });
    expect(s.data.settings.campsSeen).toBe(4);
    expect(s.celebration?.kind).toBe('goal');
  });

  it('importing data never announces a camp and keeps what the file says was seen', () => {
    const data = { ...emptyData(), checkIns: Array.from({ length: 40 }, (_, i) => checkIn(i + 1)), settings: { birthday: null, campsSeen: 2 } };
    const s = run(start(), { type: 'data/replace', data });
    expect(s.campReached).toBeNull();
    expect(s.data.settings.campsSeen).toBe(2);
  });
});

describe('check-ins, settings and replace', () => {
  const checkIn = (week: number, forward = '') => ({
    week, forward, blockers: '', control: '', nextAction: '', completedAt: T,
  });

  it('saves one check-in per week, sorted, and can delete it', () => {
    let s = run(start(),
      { type: 'checkin/save', checkIn: checkIn(4) },
      { type: 'checkin/save', checkIn: checkIn(2) },
      { type: 'checkin/save', checkIn: checkIn(4, 'edited') });
    expect(s.data.checkIns.map((c) => [c.week, c.forward])).toEqual([[2, ''], [4, 'edited']]);
    expect(computeElevation(s.data).earned).toBe(2);
    s = run(s, { type: 'checkin/delete', week: 2 });
    expect(computeElevation(s.data).earned).toBe(1);
  });

  it('updates settings', () => {
    const s = run(start(), { type: 'settings/update', patch: { birthday: '07-19' } });
    expect(s.data.settings.birthday).toBe('07-19');
  });

  it('replacing data (import/reset) does not celebrate', () => {
    const imported = { ...emptyData(), goals: [makeGoal({ achieved: true })] };
    const s = run(start(), { type: 'data/replace', data: imported });
    expect(s.data).toBe(imported);
    expect(s.celebration).toBeNull();
  });

  it('never mutates the previous state', () => {
    const before = run(start(), { type: 'goal/add', goal: makeGoal({ milestones: [makeMilestone()] }) });
    const snapshot = JSON.stringify(before);
    run(before,
      { type: 'milestone/setDone', goalId: 'g1', id: 'm1', done: true, today: T },
      { type: 'goal/setAchieved', id: 'g1', achieved: true, today: T },
      { type: 'goal/delete', id: 'g1' });
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

describe('data/replace with expect (used by sync)', () => {
  it('replaces the plan only if it is still the one that was compared', () => {
    const before = initialState(emptyData());
    const incoming = { ...emptyData(), goals: [makeGoal({ id: 'from-sync' })] };
    // Nothing happened in between: the replacement is made.
    expect(reducer(before, { type: 'data/replace', data: incoming, expect: before.data }).data).toBe(incoming);
    // The user added a goal first: the replacement is dropped and the goal survives.
    const edited = reducer(before, { type: 'goal/add', goal: makeGoal({ id: 'typed-first' }) });
    const after = reducer(edited, { type: 'data/replace', data: incoming, expect: before.data });
    expect(after).toBe(edited);
    expect(after.data.goals.map((g) => g.id)).toEqual(['typed-first']);
    // Without expect (import, reset, a choice in a dialog) it always replaces, as before.
    expect(reducer(edited, { type: 'data/replace', data: incoming }).data).toBe(incoming);
  });
});
