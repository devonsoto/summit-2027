import {
  CATEGORIES, GOAL_TYPES, MOTIVES, PRIORITIES, RACE_STATUSES, RACE_TYPES, SCHEMA_VERSION, emptyData,
} from '../types';
import type { AppData, CheckIn, Goal, GoalType, IfThen, Milestone, Motive, Race } from '../types';
import { normaliseBirthday } from './calendar';
import { CAMPS, campIndexFor } from './camps';
import { WEEKS_IN_2027, isIn2027, isValidYMD, weekEnd2027 } from './dates';
import { computeElevation } from './points';
import { sanitiseMentalPlan } from './sportPsych';
import { newId } from './ids';

export const STORAGE_KEY = 'summit-2027:data';

export type ParseResult = { ok: true; data: AppData } | { ok: false; error: string };

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 5000): string => (typeof v === 'string' ? v.slice(0, max) : '');
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T =>
  typeof v === 'string' && (options as readonly string[]).includes(v) ? (v as T) : fallback;
const dateOr = <T>(v: unknown, fallback: T): string | T => (isValidYMD(v) ? v : fallback);

/**
 * Completion dates are whatever "today" was when something was ticked off, so
 * unlike planned dates they can honestly fall just outside 2027: a milestone
 * done in December 2026, or week 52's check-in written in early January 2028.
 * Anything outside the year either side of the plan is not a date this app
 * could have produced, so it is dropped in favour of the planned date.
 */
export const COMPLETION_WINDOW = { from: '2026-01-01', to: '2028-12-31' } as const;
export const isCompletionDate = (v: unknown): v is string =>
  isValidYMD(v) && v >= COMPLETION_WINDOW.from && v <= COMPLETION_WINDOW.to;
const completionOr = <T>(v: unknown, fallback: T): string | T => (isCompletionDate(v) ? v : fallback);

/**
 * Version 1 -> 2: completion dates became required for the elevation profile.
 * Version 1 stored no finish date for races and could hold completed items
 * without a date, so each one falls back to its planned date.
 */
export function migrateV1toV2(raw: Rec): Rec {
  const goals = Array.isArray(raw.goals)
    ? raw.goals.map((g: unknown) => {
        if (!isRec(g)) return g;
        const milestones = Array.isArray(g.milestones)
          ? g.milestones.map((m: unknown) =>
              isRec(m) && m.done === true && !isValidYMD(m.doneAt)
                ? { ...m, doneAt: isValidYMD(m.date) ? m.date : g.deadline }
                : m,
            )
          : g.milestones;
        return {
          ...g,
          milestones,
          achievedAt: g.achieved === true && !isValidYMD(g.achievedAt) ? g.deadline : g.achievedAt,
        };
      })
    : raw.goals;
  const races = Array.isArray(raw.races)
    ? raw.races.map((r: unknown) =>
        isRec(r) && r.status === 'finished' && !isValidYMD(r.finishedAt) ? { ...r, finishedAt: r.date } : r,
      )
    : raw.races;
  return { ...raw, goals, races, version: 2 };
}

/**
 * Bring older saved shapes up to the current schema, one version at a time.
 * Data saved without a version number is treated as version 1.
 */
export function migrate(raw: unknown): { ok: true; raw: Rec } | { ok: false; error: string } {
  if (!isRec(raw)) return { ok: false, error: 'This is not a Summit 2027 backup (expected a JSON object).' };
  const version = raw.version === undefined ? 1 : raw.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: 'This file has an unreadable version number.' };
  }
  if (version > SCHEMA_VERSION) {
    return { ok: false, error: `This backup was made by a newer version of the app (schema ${version}).` };
  }
  let current: Rec = { ...raw, version };
  if (version === 1) current = migrateV1toV2(current);
  // 2 -> 3 changes no data: version 3 only adds the optional Race.mentalPlan.
  return { ok: true, raw: { ...current, version: SCHEMA_VERSION } };
}

/** A milestone or if-then plan with a missing or repeated id keeps its content and gets a fresh id. */
function uniqueId(value: unknown, seen: Set<string>): string {
  let id = str(value, 100);
  while (!id || seen.has(id)) id = newId();
  seen.add(id);
  return id;
}

function parseMilestone(v: unknown, seen: Set<string>): Milestone | null {
  if (!isRec(v)) return null;
  const id = uniqueId(v.id, seen);
  const done = v.done === true;
  return {
    id,
    title: str(v.title, 300),
    // The app only plans 2027: a milestone dated outside it is kept, but undated.
    date: isIn2027(v.date) ? v.date : '',
    done,
    doneAt: done ? completionOr(v.doneAt, null) : null,
  };
}

/** A completed milestone always carries a date: its own, else its planned date, else the goal's deadline. */
function withDoneDate(m: Milestone, deadline: string): Milestone {
  return m.done && m.doneAt === null ? { ...m, doneAt: m.date !== '' ? m.date : deadline } : m;
}

function parseIfThen(v: unknown, seen: Set<string>): IfThen | null {
  if (!isRec(v)) return null;
  const id = uniqueId(v.id, seen);
  return { id, situation: str(v.situation, 500), action: str(v.action, 500) };
}

function parseGoal(v: unknown): Goal | string {
  if (!isRec(v)) return 'a goal is not an object';
  const id = str(v.id, 100);
  const title = str(v.title, 300).trim();
  if (!id) return 'a goal has no id';
  if (!title) return 'a goal has no title';
  if (!isValidYMD(v.deadline)) return `goal "${title}" has no valid deadline`;
  if (!isIn2027(v.deadline)) return `goal "${title}" has a deadline outside 2027 (${v.deadline})`;
  const confidence =
    typeof v.confidence === 'number' && Number.isFinite(v.confidence)
      ? Math.min(10, Math.max(1, Math.round(v.confidence)))
      : null;
  const achieved = v.achieved === true;
  const milestoneIds = new Set<string>();
  const ifThenIds = new Set<string>();
  return {
    id,
    title,
    target: str(v.target, 500),
    deadline: v.deadline,
    category: oneOf(v.category, CATEGORIES, 'Other'),
    why: str(v.why),
    motive: oneOf<Motive>(v.motive, MOTIVES, ''),
    goalType: oneOf<GoalType>(v.goalType, GOAL_TYPES, ''),
    control: str(v.control),
    notControl: str(v.notControl),
    bestOutcome: str(v.bestOutcome),
    obstacle: str(v.obstacle),
    ifThens: (Array.isArray(v.ifThens) ? v.ifThens : [])
      .map((x) => parseIfThen(x, ifThenIds))
      .filter((x): x is IfThen => x !== null),
    milestones: (Array.isArray(v.milestones) ? v.milestones : [])
      .map((x) => parseMilestone(x, milestoneIds))
      .filter((x): x is Milestone => x !== null)
      .map((m) => withDoneDate(m, v.deadline as string)),
    confidence,
    achieved,
    achievedAt: achieved ? completionOr(v.achievedAt, v.deadline) : null,
    archived: v.archived === true,
    createdAt: dateOr(v.createdAt, v.deadline),
  };
}

function parseRace(v: unknown): Race | string {
  if (!isRec(v)) return 'a race is not an object';
  const id = str(v.id, 100);
  const name = str(v.name, 300).trim();
  if (!id) return 'a race has no id';
  if (!name) return 'a race has no name';
  if (!isValidYMD(v.date)) return `race "${name}" has no valid date`;
  if (!isIn2027(v.date)) return `race "${name}" is dated outside 2027 (${v.date})`;
  const status = oneOf(v.status, RACE_STATUSES, 'planned');
  const mentalPlan = sanitiseMentalPlan(v.mentalPlan);
  return {
    ...(mentalPlan ? { mentalPlan } : {}),
    id,
    name,
    date: v.date,
    type: oneOf(v.type, RACE_TYPES, 'Other'),
    distance: str(v.distance, 300),
    location: str(v.location, 300),
    priority: oneOf(v.priority, PRIORITIES, 'B'),
    goalTime: str(v.goalTime, 100),
    goalId: typeof v.goalId === 'string' && v.goalId ? v.goalId : null,
    status,
    finishedAt: status === 'finished' ? completionOr(v.finishedAt, v.date) : null,
    resultTime: str(v.resultTime, 100),
    notes: str(v.notes),
  };
}

function parseCheckIn(v: unknown): CheckIn | string {
  if (!isRec(v)) return 'a check-in is not an object';
  const week = v.week;
  if (typeof week !== 'number' || !Number.isInteger(week) || week < 1 || week > WEEKS_IN_2027) {
    return 'a check-in has a week number outside 1–52';
  }
  if (!isValidYMD(v.completedAt)) return `the check-in for week ${week} has no valid date`;
  return {
    week,
    forward: str(v.forward),
    blockers: str(v.blockers),
    control: str(v.control),
    nextAction: str(v.nextAction),
    // A date outside the window is replaced by the last day of that week.
    completedAt: isCompletionDate(v.completedAt) ? v.completedAt : weekEnd2027(week),
  };
}

/**
 * Validate anything read from storage or an imported file and return clean
 * AppData. Structural problems (wrong container types, items without an id,
 * title or date, and goal deadlines or race dates outside 2027, which the app
 * itself never allows) are errors; unknown extra fields are dropped and optional
 * fields fall back to defaults.
 */
export function parseAppData(input: unknown): ParseResult {
  const migrated = migrate(input);
  if (!migrated.ok) return migrated;
  const raw = migrated.raw;

  for (const key of ['goals', 'races', 'checkIns'] as const) {
    if (!Array.isArray(raw[key])) return { ok: false, error: `This file has no "${key}" list.` };
  }
  const data = emptyData();
  const ids = new Set<string>();

  for (const item of raw.goals as unknown[]) {
    const goal = parseGoal(item);
    if (typeof goal === 'string') return { ok: false, error: `Could not read the file: ${goal}.` };
    if (ids.has(goal.id)) return { ok: false, error: `Could not read the file: two goals share the id "${goal.id}".` };
    ids.add(goal.id);
    data.goals.push(goal);
  }
  const raceIds = new Set<string>();
  for (const item of raw.races as unknown[]) {
    const race = parseRace(item);
    if (typeof race === 'string') return { ok: false, error: `Could not read the file: ${race}.` };
    if (raceIds.has(race.id)) return { ok: false, error: `Could not read the file: two races share the id "${race.id}".` };
    raceIds.add(race.id);
    // A link to a goal that is not in the file is dropped rather than left dangling.
    data.races.push(ids.has(race.goalId ?? '') ? race : { ...race, goalId: null });
  }
  const weeks = new Map<number, CheckIn>();
  for (const item of raw.checkIns as unknown[]) {
    const checkIn = parseCheckIn(item);
    if (typeof checkIn === 'string') return { ok: false, error: `Could not read the file: ${checkIn}.` };
    weeks.set(checkIn.week, checkIn);
  }
  data.checkIns = [...weeks.values()].sort((a, b) => a.week - b.week);
  const settings = isRec(raw.settings) ? raw.settings : {};
  // The file's "camps already announced" is only trusted when it names a real camp, and it can never be
  // lower than the camp this plan has already reached (those would otherwise be announced late).
  const seen = settings.campsSeen;
  const claimed = CAMPS.some((camp) => camp.index === seen) ? (seen as number) : 0;
  data.settings = {
    birthday: normaliseBirthday(settings.birthday),
    campsSeen: Math.max(claimed, campIndexFor(computeElevation(data).progress)),
  };
  return { ok: true, data };
}

/**
 * True when stored plan text carries an older schema number than this build's.
 * Only an older build of the app (for example one still open in another tab
 * while a new version is deployed) writes that, and it would have dropped any
 * field it does not know, so another tab must not adopt it.
 */
export function writtenByOlderBuild(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const version = (value as { version?: unknown }).version;
    return typeof version === 'number' && Number.isInteger(version) && version < SCHEMA_VERSION;
  } catch {
    return false;
  }
}

export function parseJson(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This file is not valid JSON.' };
  }
  return parseAppData(raw);
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export interface LoadResult {
  data: AppData;
  /** Set when something was stored but could not be read; the raw text is kept under a backup key. */
  warning: string | null;
}

export function loadData(storage: StorageLike | null = browserStorage()): LoadResult {
  if (!storage) return { data: emptyData(), warning: 'This browser is not allowing storage, so changes will not be saved.' };
  let text: string | null;
  try {
    text = storage.getItem(STORAGE_KEY);
  } catch {
    return { data: emptyData(), warning: 'This browser is not allowing storage, so changes will not be saved.' };
  }
  if (text === null) return { data: emptyData(), warning: null };
  const result = parseJson(text);
  if (result.ok) return { data: result.data, warning: null };
  try {
    storage.setItem(`${STORAGE_KEY}:unreadable`, text);
  } catch {
    // nothing more we can do
  }
  return {
    data: emptyData(),
    warning: `Saved data could not be read (${result.error}) A copy was kept in this browser under "${STORAGE_KEY}:unreadable".`,
  };
}

/** Returns false when the data could not be written (private mode, quota, blocked storage). */
export function saveData(data: AppData, storage: StorageLike | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function serialise(data: AppData): string {
  return JSON.stringify(data, null, 2);
}
