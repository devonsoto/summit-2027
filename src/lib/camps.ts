/** Progress markers on the way up. Each is reached once its share of the planned elevation is earned. */
export interface Camp {
  index: number;
  name: string;
  /** Share of planned elevation, 0–1. */
  at: number;
}

export const CAMPS: readonly Camp[] = [
  { index: 0, name: 'Trailhead', at: 0 },
  { index: 1, name: 'Base Camp', at: 0.25 },
  { index: 2, name: 'High Camp', at: 0.5 },
  { index: 3, name: 'The Ridge', at: 0.75 },
  { index: 4, name: 'Summit', at: 1 },
];

/** Index of the highest camp reached at this progress (0 = still at the trailhead). */
export function campIndexFor(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  let index = 0;
  // A hair of tolerance so 13/52 (exactly 25%) is not lost to floating point.
  for (const camp of CAMPS) if (progress + 1e-9 >= camp.at) index = camp.index;
  return index;
}

/** The next camp above this progress, or null at the summit. */
export function nextCamp(progress: number): Camp | null {
  return CAMPS[campIndexFor(progress) + 1] ?? null;
}
