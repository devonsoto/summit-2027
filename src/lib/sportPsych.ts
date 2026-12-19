import { SPORT_PRINCIPLES } from '../data/sportPsych';
import type { RaceMoment, SportPrinciple } from '../data/sportPsych';
import type { Race } from '../types';

/** A race's own mental plan: what he has written for each moment. Moments left blank are simply absent. */
export type MentalPlan = Partial<Record<RaceMoment, string>>;

export interface MomentInfo {
  moment: RaceMoment;
  label: string;
  /** What to write here. An instruction for the form, not a claim about what works. */
  prompt: string;
}

/** The moments of a race, in the order they happen. */
export const RACE_MOMENTS: readonly MomentInfo[] = [
  { moment: 'weeks-before', label: 'Weeks before', prompt: 'What you will practise in training so it is ready on the day.' },
  { moment: 'race-week', label: 'Race week', prompt: 'What you will settle early, and what you will keep your mind on.' },
  { moment: 'race-morning', label: 'Race morning', prompt: 'Your routine, step by step, from waking up to the start line.' },
  { moment: 'during', label: 'During the race', prompt: 'Your cue words and what you will pay attention to.' },
  { moment: 'when-it-hurts', label: 'When it hurts', prompt: 'An if–then for the bad patch: if it gets hard at this point, then I will do this.' },
  { moment: 'after', label: 'After', prompt: 'How you will look back on it, whatever the result.' },
];

const MOMENT_IDS: readonly string[] = RACE_MOMENTS.map((m) => m.moment);
const MAX_LENGTH = 2000;

/** The only doorway from the UI to the sport-psychology file, by moment. */
export function sportPrinciplesFor(moment: RaceMoment): SportPrinciple[] {
  return SPORT_PRINCIPLES.filter((p) => p.moments.includes(moment));
}

/** True when any principle shown for this moment carries an athlete example. */
export function momentHasExamples(moment: RaceMoment): boolean {
  return sportPrinciplesFor(moment).some((p) => p.examples.length > 0);
}

/**
 * A stored or imported mental plan, made safe: only the six known moments,
 * only non-empty text, trimmed and capped. Returns undefined when nothing is left.
 */
export function sanitiseMentalPlan(value: unknown): MentalPlan | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const plan: MentalPlan = {};
  for (const [key, text] of Object.entries(value as Record<string, unknown>)) {
    if (!MOMENT_IDS.includes(key) || typeof text !== 'string') continue;
    const trimmed = text.trim().slice(0, MAX_LENGTH);
    if (trimmed !== '') plan[key as RaceMoment] = trimmed;
  }
  return Object.keys(plan).length > 0 ? plan : undefined;
}

/** A race is "mentally ready" once there is a written plan for the hardest part. */
export function hasHurtPlan(race: Pick<Race, 'mentalPlan'>): boolean {
  return (race.mentalPlan?.['when-it-hurts'] ?? '').trim() !== '';
}

/** How many of the six moments have something written. */
export function plannedMoments(race: Pick<Race, 'mentalPlan'>): number {
  return RACE_MOMENTS.filter((m) => (race.mentalPlan?.[m.moment] ?? '').trim() !== '').length;
}
