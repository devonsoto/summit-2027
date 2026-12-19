import { describe, expect, it } from 'vitest';
import { SCENE, leftEdgeAt, rightEdgeAt } from './mountain';
import {
  CAMP_SITES, CONTOURS, RANGES, SNOW_CAP, SNOW_LINE_Y, STARS, TREES, TREE_LINE_Y, hazed, skyFor,
} from './scenery';

const inside = (x: number, y: number, slack = 0.5) => x >= leftEdgeAt(y) - slack && x <= rightEdgeAt(y) + slack;

describe('generated scenery', () => {
  it('has three ranges, farthest first, each a closed path', () => {
    expect(RANGES.map((r) => r.depth)).toEqual([0, 0.5, 1]);
    for (const range of RANGES) {
      expect(range.path.startsWith('M')).toBe(true);
      expect(range.path.endsWith('Z')).toBe(true);
      expect(range.path).not.toContain('NaN');
    }
  });

  it('draws strata from just above the base to just below the summit', () => {
    expect(CONTOURS.length).toBeGreaterThanOrEqual(12);
    for (let i = 1; i < CONTOURS.length; i++) expect(CONTOURS[i]!.y).toBeLessThan(CONTOURS[i - 1]!.y);
    expect(CONTOURS[0]!.y).toBeLessThan(SCENE.baseY);
    expect(CONTOURS.at(-1)!.y).toBeGreaterThan(SCENE.summitY);
    for (const c of CONTOURS) expect(c.path).not.toContain('NaN');
  });

  it('keeps the snow cap on the mountain and above the tree line', () => {
    expect(SNOW_CAP.length).toBeGreaterThan(12);
    for (const p of SNOW_CAP) {
      expect(inside(p.x, p.y)).toBe(true);
      expect(p.y).toBeLessThan(TREE_LINE_Y);
    }
    expect(SNOW_CAP.some((p) => p.y === SCENE.summitY)).toBe(true);
    expect(SNOW_LINE_Y).toBeLessThan(TREE_LINE_Y);
  });

  it('plants trees on the mountain, below the tree line, thinning with height', () => {
    expect(TREES.length).toBeGreaterThan(25);
    for (const tree of TREES) {
      expect(inside(tree.x, tree.y)).toBe(true);
      expect(tree.y).toBeGreaterThanOrEqual(TREE_LINE_Y);
      expect(tree.y).toBeLessThanOrEqual(SCENE.baseY);
    }
    const middle = (TREE_LINE_Y + SCENE.baseY) / 2;
    const upper = TREES.filter((t) => t.y < middle);
    const lower = TREES.filter((t) => t.y >= middle);
    expect(lower.length).toBeGreaterThan(upper.length * 2);
    const mean = (list: typeof TREES) => list.reduce((n, t) => n + t.size, 0) / Math.max(1, list.length);
    expect(mean(lower)).toBeGreaterThan(mean(upper));
  });

  it('places the five camps on the trail at their heights', () => {
    expect(CAMP_SITES.map((c) => c.name)).toEqual(['Trailhead', 'Base Camp', 'High Camp', 'The Ridge', 'Summit']);
    expect(CAMP_SITES[0]).toMatchObject({ x: 430, y: 400 });
    expect(CAMP_SITES[4]).toMatchObject({ x: 600, y: 70 });
    expect(CAMP_SITES[2]!.y).toBeCloseTo((SCENE.baseY + SCENE.summitY) / 2, 0);
    for (const camp of CAMP_SITES) expect(inside(camp.x, camp.y)).toBe(true);
  });

  it('scatters a fixed set of stars in the upper sky', () => {
    expect(STARS).toHaveLength(70);
    expect(STARS.every((s) => s.y <= 215 && s.x >= 0 && s.x <= SCENE.width)).toBe(true);
  });
});

describe('skyFor', () => {
  it('is night at the trailhead and sunrise at the summit', () => {
    const night = skyFor(0);
    const dawn = skyFor(1);
    expect(night.stops).toHaveLength(5);
    expect(night.stops[0]!.color).toBe('rgb(5, 11, 26)');
    expect(dawn.stops[4]!.color).toBe('rgb(255, 217, 160)');
    expect(night.starOpacity).toBe(1);
    expect(dawn.starOpacity).toBe(0);
    expect(dawn.sunY).toBeLessThan(night.sunY);
    expect(dawn.sunOpacity).toBeGreaterThan(night.sunOpacity);
  });

  it('brightens steadily and tolerates out-of-range input', () => {
    let previous = Infinity;
    for (let p = 0; p <= 1.0001; p += 0.1) {
      const sky = skyFor(p);
      expect(sky.sunY).toBeLessThanOrEqual(previous);
      previous = sky.sunY;
    }
    expect(skyFor(-2)).toEqual(skyFor(0));
    expect(skyFor(9)).toEqual(skyFor(1));
    expect(skyFor(Number.NaN)).toEqual(skyFor(0));
  });

  it('hazes far ranges more than near ones', () => {
    const sky = skyFor(1);
    const far = hazed(RANGES[0]!, sky);
    const near = hazed(RANGES[2]!, sky);
    const brightness = (rgb: string) => rgb.match(/\d+/g)!.map(Number).reduce((a, b) => a + b, 0);
    expect(brightness(far)).toBeGreaterThan(brightness(near));
  });
});
