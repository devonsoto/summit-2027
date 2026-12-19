/** True when the person has asked their device for less motion. */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/** True on touch-first devices, where there is no Escape key to mention. */
export function prefersCoarsePointer(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
}

/** Shared timing for scripted motion, in milliseconds. The CSS tokens in styles.css mirror the short ones. */
export const DURATION = {
  quick: 140,
  base: 220,
  slow: 420,
  /** Longest climb between two heights. */
  climb: 1500,
  /** Crouch before dropping in. */
  ready: 380,
  /** Slide to a stop and settle. */
  stop: 520,
  pause: 260,
  toast: 6500,
  campToast: 4500,
  float: 1500,
} as const;

/** How long a descent of the given height (scene units) takes: short runs are quick, the full face is about 2.7s. */
export function rideDuration(drop: number): number {
  return Math.round(Math.min(2700, Math.max(900, 900 + drop * 5.6)));
}

/** How long the walk back up a trail distance (scene units) takes. */
export function returnDuration(distance: number): number {
  return Math.round(Math.min(1900, Math.max(700, 700 + distance * 0.9)));
}
