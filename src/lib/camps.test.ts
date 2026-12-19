import { describe, expect, it } from 'vitest';
import { CAMPS, campIndexFor, nextCamp } from './camps';

describe('camps', () => {
  it('are the five agreed markers', () => {
    expect(CAMPS.map((c) => [c.name, c.at])).toEqual([
      ['Trailhead', 0], ['Base Camp', 0.25], ['High Camp', 0.5], ['The Ridge', 0.75], ['Summit', 1],
    ]);
  });

  it('maps progress to the highest camp reached', () => {
    expect(campIndexFor(0)).toBe(0);
    expect(campIndexFor(0.2499)).toBe(0);
    expect(campIndexFor(0.25)).toBe(1);
    expect(campIndexFor(13 / 52)).toBe(1);
    expect(campIndexFor(0.5)).toBe(2);
    expect(campIndexFor(0.7499)).toBe(2);
    expect(campIndexFor(0.75)).toBe(3);
    expect(campIndexFor(0.999)).toBe(3);
    expect(campIndexFor(1)).toBe(4);
    expect(campIndexFor(Number.NaN)).toBe(0);
  });

  it('knows the next camp', () => {
    expect(nextCamp(0)?.name).toBe('Base Camp');
    expect(nextCamp(0.6)?.name).toBe('The Ridge');
    expect(nextCamp(1)).toBeNull();
  });
});
