import type { AppData, CheckIn, Goal, Milestone, Race, Settings, YMD } from '../types';
import { campIndexFor } from './camps';
import { POINTS, computeElevation } from './points';

export interface Celebration {
  /** Increases with every celebration so the scene can tell them apart. */
  seq: number;
  kind: 'goal' | 'race';
  title: string;
  points: number;
}

export interface State {
  data: AppData;
  /** Not persisted: the most recent "goal achieved / race finished" moment. */
  celebration: Celebration | null;
  /** Not persisted: the camp that was just reached for the first time. */
  campReached: { seq: number; index: number } | null;
}

export type Action =
  | { type: 'goal/add'; goal: Goal }
  | { type: 'goal/update'; id: string; patch: Partial<Omit<Goal, 'id' | 'milestones' | 'achieved' | 'achievedAt'>> }
  | { type: 'goal/setAchieved'; id: string; achieved: boolean; today: YMD }
  | { type: 'goal/delete'; id: string }
  | { type: 'milestone/add'; goalId: string; milestone: Milestone }
  | { type: 'milestone/update'; goalId: string; id: string; patch: Partial<Pick<Milestone, 'title' | 'date'>> }
  | { type: 'milestone/setDone'; goalId: string; id: string; done: boolean; today: YMD }
  | { type: 'milestone/delete'; goalId: string; id: string }
  | { type: 'race/add'; race: Race; today: YMD }
  | { type: 'race/update'; id: string; patch: Partial<Omit<Race, 'id' | 'finishedAt'>>; today: YMD }
  | { type: 'race/delete'; id: string }
  | { type: 'checkin/save'; checkIn: CheckIn }
  | { type: 'checkin/delete'; week: number }
  | { type: 'settings/update'; patch: Partial<Settings> }
  | { type: 'data/replace'; data: AppData; expect?: AppData };

export function initialState(data: AppData): State {
  return { data, celebration: null, campReached: null };
}

function celebrate(state: State, kind: Celebration['kind'], title: string): Celebration {
  return {
    seq: (state.celebration?.seq ?? 0) + 1,
    kind,
    title,
    points: kind === 'goal' ? POINTS.goal : POINTS.race,
  };
}

function mapGoal(data: AppData, id: string, fn: (goal: Goal) => Goal): AppData {
  return { ...data, goals: data.goals.map((g) => (g.id === id ? fn(g) : g)) };
}

/** A finish is dated on race day, or on the day it was marked if that comes first. */
function finishDate(race: Race, today: YMD): YMD | null {
  if (race.status !== 'finished') return null;
  return today < race.date ? today : race.date;
}

/**
 * Every change goes through here. After the change is applied, a camp that was
 * crossed on the way up, and never announced before, is announced exactly once.
 */
export function reducer(state: State, action: Action): State {
  const next = apply(state, action);
  if (next === state || action.type === 'data/replace' || action.type === 'settings/update') return next;
  const before = campIndexFor(computeElevation(state.data).progress);
  const after = campIndexFor(computeElevation(next.data).progress);
  if (after > before && after > next.data.settings.campsSeen) {
    return {
      ...next,
      data: { ...next.data, settings: { ...next.data.settings, campsSeen: after } },
      campReached: { seq: (state.campReached?.seq ?? 0) + 1, index: after },
    };
  }
  return next;
}

function apply(state: State, action: Action): State {
  const { data } = state;
  switch (action.type) {
    case 'goal/add':
      if (data.goals.some((g) => g.id === action.goal.id)) return state;
      return { ...state, data: { ...data, goals: [...data.goals, action.goal] } };

    case 'goal/update':
      return { ...state, data: mapGoal(data, action.id, (g) => ({ ...g, ...action.patch })) };

    case 'goal/setAchieved': {
      const goal = data.goals.find((g) => g.id === action.id);
      if (!goal || goal.achieved === action.achieved) return state;
      return {
        data: mapGoal(data, action.id, (g) => ({
          ...g,
          achieved: action.achieved,
          achievedAt: action.achieved ? action.today : null,
        })),
        celebration: action.achieved ? celebrate(state, 'goal', goal.title) : state.celebration,
        campReached: state.campReached,
      };
    }

    case 'goal/delete':
      return {
        ...state,
        data: {
          ...data,
          goals: data.goals.filter((g) => g.id !== action.id),
          races: data.races.map((r) => (r.goalId === action.id ? { ...r, goalId: null } : r)),
        },
      };

    case 'milestone/add':
      return {
        ...state,
        data: mapGoal(data, action.goalId, (g) => ({ ...g, milestones: [...g.milestones, action.milestone] })),
      };

    case 'milestone/update':
      return {
        ...state,
        data: mapGoal(data, action.goalId, (g) => ({
          ...g,
          milestones: g.milestones.map((m) => (m.id === action.id ? { ...m, ...action.patch } : m)),
        })),
      };

    case 'milestone/setDone':
      return {
        ...state,
        data: mapGoal(data, action.goalId, (g) => ({
          ...g,
          milestones: g.milestones.map((m) =>
            m.id === action.id && m.done !== action.done
              ? { ...m, done: action.done, doneAt: action.done ? action.today : null }
              : m,
          ),
        })),
      };

    case 'milestone/delete':
      return {
        ...state,
        data: mapGoal(data, action.goalId, (g) => ({
          ...g,
          milestones: g.milestones.filter((m) => m.id !== action.id),
        })),
      };

    case 'race/add': {
      if (data.races.some((r) => r.id === action.race.id)) return state;
      const race: Race = { ...action.race, finishedAt: finishDate(action.race, action.today) };
      return {
        ...state,
        data: { ...data, races: [...data.races, race] },
        celebration: race.status === 'finished' ? celebrate(state, 'race', race.name) : state.celebration,
      };
    }

    case 'race/update': {
      const before = data.races.find((r) => r.id === action.id);
      if (!before) return state;
      const merged: Race = { ...before, ...action.patch };
      const justFinished = before.status !== 'finished' && merged.status === 'finished';
      // Keep the original finish date while a race stays finished; set or clear it when the status changes.
      const after: Race = {
        ...merged,
        finishedAt: merged.status === 'finished' ? (justFinished ? finishDate(merged, action.today) : before.finishedAt ?? merged.date) : null,
      };
      return {
        ...state,
        data: { ...data, races: data.races.map((r) => (r.id === action.id ? after : r)) },
        celebration: justFinished ? celebrate(state, 'race', after.name) : state.celebration,
      };
    }

    case 'race/delete':
      return { ...state, data: { ...data, races: data.races.filter((r) => r.id !== action.id) } };

    case 'checkin/save': {
      const others = data.checkIns.filter((c) => c.week !== action.checkIn.week);
      return {
        ...state,
        data: { ...data, checkIns: [...others, action.checkIn].sort((a, b) => a.week - b.week) },
      };
    }

    case 'checkin/delete':
      return { ...state, data: { ...data, checkIns: data.checkIns.filter((c) => c.week !== action.week) } };

    case 'settings/update':
      return { ...state, data: { ...data, settings: { ...data.settings, ...action.patch } } };

    case 'data/replace':
      // Sync passes `expect` (the plan it compared against): if the plan has changed since, the replacement is dropped.
      if (action.expect !== undefined && action.expect !== data) return state;
      // Imported or reset data never triggers a celebration.
      return { ...state, data: action.data };
  }
}
