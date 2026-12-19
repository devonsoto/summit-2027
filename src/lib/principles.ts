import { PRINCIPLES } from '../data/research';
import type { Era, Principle, Step } from '../data/research';

/** The only doorway from the UI to the research file. */
export function principlesFor(step: Step): Principle[] {
  return PRINCIPLES.filter((p) => p.steps.includes(step));
}

export function principlesByEra(era: Era): Principle[] {
  return PRINCIPLES.filter((p) => p.era === era);
}

/** The one entry that explains why certain calendar dates are marked. */
export const FRESH_START_PRINCIPLE_ID = 'fresh-start-effect';

/** Fresh-start markers quote only the fresh-start entry, not everything tagged 'calendar'. */
export function freshStartPrinciples(): Principle[] {
  return PRINCIPLES.filter((p) => p.id === FRESH_START_PRINCIPLE_ID && p.steps.includes('calendar'));
}

/** Only http(s) links are ever rendered as links. */
export function safeUrl(url: string | undefined): string | null {
  if (!url) return null;
  return /^https?:\/\//i.test(url.trim()) ? url.trim() : null;
}
