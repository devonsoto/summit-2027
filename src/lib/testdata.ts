import type { Goal, Milestone, Race } from '../types';

/** Builders used by the unit tests. */
export function makeGoal(over: Partial<Goal> = {}): Goal {
  return {
    id: 'g1', title: 'Goal', target: '', deadline: '2027-06-30', category: 'Other', why: '', motive: '', goalType: '',
    control: '', notControl: '', bestOutcome: '', obstacle: '', ifThens: [], milestones: [], confidence: null,
    achieved: false, achievedAt: null, archived: false, createdAt: '2026-12-18', ...over,
  };
}

export function makeMilestone(over: Partial<Milestone> = {}): Milestone {
  return { id: 'm1', title: 'Step', date: '2027-03-01', done: false, doneAt: null, ...over };
}

export function makeRace(over: Partial<Race> = {}): Race {
  return {
    id: 'r1', name: 'Race', date: '2027-05-01', type: 'Running', distance: '', location: '', priority: 'A',
    goalTime: '', goalId: null, status: 'planned', finishedAt: null, resultTime: '', notes: '', ...over,
  };
}
