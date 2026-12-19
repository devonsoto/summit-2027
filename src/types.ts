import type { RaceMoment } from './data/sportPsych';

/** All dates are local-calendar strings 'YYYY-MM-DD'. See src/lib/dates.ts. */
export type YMD = string;

export const CATEGORIES = [
  'Race/Training',
  'Career',
  'Health',
  'Relationships',
  'Money',
  'Learning',
  'Adventure',
  'Other',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const GOAL_TYPES = ['outcome', 'process'] as const;
export type GoalType = (typeof GOAL_TYPES)[number] | '';

/** Whose goal is it: something he wants, or something he feels he should do. */
export const MOTIVES = ['want', 'should'] as const;
export type Motive = (typeof MOTIVES)[number] | '';

export interface Milestone {
  id: string;
  title: string;
  /** Planned date; '' when undated. */
  date: YMD | '';
  done: boolean;
  /** Day it was ticked off; null while open. */
  doneAt: YMD | null;
}

export interface IfThen {
  id: string;
  situation: string;
  action: string;
}

export interface Goal {
  id: string;
  title: string;
  target: string;
  deadline: YMD;
  category: Category;
  why: string;
  motive: Motive;
  goalType: GoalType;
  control: string;
  /** What is not up to him (weather, competitors, placing). */
  notControl: string;
  bestOutcome: string;
  obstacle: string;
  ifThens: IfThen[];
  milestones: Milestone[];
  /** 1–10, or null when the confidence step was skipped. */
  confidence: number | null;
  achieved: boolean;
  achievedAt: YMD | null;
  archived: boolean;
  createdAt: YMD;
}

export const RACE_TYPES = ['Triathlon', 'Hyrox', 'Running', 'Cycling', 'Snowboard', 'Other'] as const;
export type RaceType = (typeof RACE_TYPES)[number];

export const PRIORITIES = ['A', 'B', 'C'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const RACE_STATUSES = ['planned', 'finished', 'dns-dnf'] as const;
export type RaceStatus = (typeof RACE_STATUSES)[number];

export interface Race {
  id: string;
  name: string;
  date: YMD;
  type: RaceType;
  distance: string;
  location: string;
  priority: Priority;
  goalTime: string;
  goalId: string | null;
  status: RaceStatus;
  /** Day the finish was earned (the race date, or the day it was marked if that came first); null unless finished. */
  finishedAt: YMD | null;
  resultTime: string;
  notes: string;
  /** His own mental plan for the race, by moment (optional; moments left blank are absent). */
  mentalPlan?: Partial<Record<RaceMoment, string>>;
}

export interface CheckIn {
  /** ISO week of 2027, 1–52. */
  week: number;
  forward: string;
  blockers: string;
  control: string;
  nextAction: string;
  completedAt: YMD;
}

export interface Settings {
  /** 'MM-DD', or null when not set. */
  birthday: string | null;
  /** Highest camp (0 Trailhead … 4 Summit) already announced, so each camp is announced once. */
  campsSeen: number;
}

/**
 * 3: adds the optional `Race.mentalPlan`. No data change from 2; the bump makes
 * an older (schema 2) build refuse a newer synced copy or backup instead of
 * loading it and silently dropping the field it does not know.
 */
export const SCHEMA_VERSION = 3;

export interface AppData {
  version: typeof SCHEMA_VERSION;
  goals: Goal[];
  races: Race[];
  checkIns: CheckIn[];
  settings: Settings;
}

export function emptyData(): AppData {
  return { version: SCHEMA_VERSION, goals: [], races: [], checkIns: [], settings: { birthday: null, campsSeen: 0 } };
}
