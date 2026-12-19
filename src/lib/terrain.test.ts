import { describe, expect, it } from 'vitest';
import {
  CONTOUR_LEVELS, GRID, HEIGHT_SCALE, OUTER_HALF, RADIUS, SNOW_LINE, TRAILHEAD_HEIGHT, TREE_LINE, buildHeight, buildTerrain, buildTerrainSteps,
  buildTrail, campSites, contourLines, descentLine, forestDensity, heightFn, hikerHeight, normalAt, onSurface, pointAlong3, progressAtLength,
  radiusAtHeight, sampleHeight, trailLengthAt, trailPoint, treeSites, turnPositions,
} from './terrain';

const terrain = buildTerrain();
const trail = buildTrail(terrain);
const onGround = (p: { x: number; y: number; z: number }, slack = 0.03) =>
  Math.abs(sampleHeight(terrain, p.x, p.z) * HEIGHT_SCALE - p.y) <= slack;

describe('heightfield', () => {
  it('is deterministic', () => {
    expect(heightFn(0.31, -0.22)).toBe(heightFn(0.31, -0.22));
    const again = new Float32Array(GRID * GRID);
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) again[j * GRID + i] = heightFn(-1 + (2 * i) / (GRID - 1), -1 + (2 * j) / (GRID - 1));
    expect(Array.from(again)).toEqual(Array.from(terrain.heights));
    expect(buildTerrain()).toBe(terrain);
  });

  it('keeps every height between 0 and 1, with the summit the single highest point', () => {
    let max = -1;
    let maxIndex = -1;
    for (let k = 0; k < terrain.heights.length; k++) {
      const h = terrain.heights[k]!;
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(1);
      if (h > max) {
        max = h;
        maxIndex = k;
      }
    }
    const centre = ((GRID - 1) / 2) * GRID + (GRID - 1) / 2;
    expect(max).toBe(1);
    expect(maxIndex).toBe(centre);
    expect(Array.from(terrain.heights).filter((h) => h >= 0.999)).toHaveLength(1);
    expect(heightFn(0, 0)).toBe(1);
  });

  it('stands in a landscape: a valley floor at its foot, foothills beyond, never as high as the peak', () => {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 6.283;
      expect(heightFn(RADIUS * Math.sin(a), RADIUS * Math.cos(a))).toBeLessThan(0.02);
    }
    let far = 0;
    for (let x = -3; x <= 3; x += 0.25) for (let z = -3; z <= 3; z += 0.25) {
      if (Math.hypot(x, z) < RADIUS) continue;
      const h = heightFn(x, z);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(0.45);
      far = Math.max(far, h);
    }
    expect(far).toBeGreaterThan(0.15);
    expect(sampleHeight(terrain, 3, 3)).toBe(heightFn(3, 3));
    expect(sampleHeight(terrain, Number.NaN, 0)).toBe(0);
    const outer = buildTerrain(49, OUTER_HALF);
    expect(outer.half).toBe(3);
    expect(outer.heights[24 * 49 + 24]).toBe(1);
    expect(sampleHeight(outer, 2, -1.5)).toBeCloseTo(heightFn(2, -1.5), 6);
  });

  it('is an alpine shape: steepest near the top, with ridges, gullies and a lower second summit', () => {
    // Concave profile along the front: the top quarter of the radius gains more height than the bottom half.
    const along = (s: number) => heightFn(0, s * RADIUS);
    expect(along(0) - along(0.25)).toBeGreaterThan(along(0.5) - along(1));
    const ring = Array.from({ length: 90 }, (_, k) => heightFn(0.4 * RADIUS * Math.sin((k / 90) * 6.283), 0.4 * RADIUS * Math.cos((k / 90) * 6.283)));
    expect(Math.max(...ring) - Math.min(...ring)).toBeGreaterThan(0.18);
    const shoulder = heightFn(0.33, -0.29);
    expect(shoulder).toBeGreaterThan(0.45);
    expect(shoulder).toBeLessThan(0.8);
    expect(shoulder).toBeGreaterThan(heightFn(-0.33, 0.29) + 0.15);
    expect(forestDensity(0.2, 0.3)).toBeGreaterThanOrEqual(0);
    expect(forestDensity(0.2, 0.3)).toBeLessThanOrEqual(1);
  });

  it('interpolates between nodes and matches the function at nodes', () => {
    expect(sampleHeight(terrain, 0, 0)).toBe(1);
    const step = 2 / (GRID - 1);
    expect(sampleHeight(terrain, -1 + 30 * step, -1 + 40 * step)).toBeCloseTo(terrain.heights[40 * GRID + 30]!, 6);
    const mid = sampleHeight(terrain, -1 + 30.5 * step, -1 + 40 * step);
    const a = terrain.heights[40 * GRID + 30]!;
    const b = terrain.heights[40 * GRID + 31]!;
    expect(mid).toBeCloseTo((a + b) / 2, 6);
    expect(onSurface(terrain, 0, 0)).toEqual({ x: 0, y: HEIGHT_SCALE, z: 0 });
  });

  it('gives unit normals that point up on flat ground and outward on slopes', () => {
    const centre = (GRID - 1) / 2;
    const [nx, ny, nz] = normalAt(terrain, centre + 40, centre); // east of the summit: slope falls away to +x
    expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 6);
    expect(nx).toBeGreaterThan(0.2);
    expect(ny).toBeGreaterThan(0);
  });

  it('builds the same grid when run in slices', () => {
    const steps = buildTerrainSteps(33, 2);
    let result = steps.next();
    let pauses = 0;
    while (!result.done) {
      pauses++;
      result = steps.next();
    }
    expect(pauses).toBeGreaterThan(2);
    expect(result.value).toBe(buildTerrain(33, 2));
    expect(result.value.heights[16 * 33 + 16]).toBe(1);
  });

  it('a coarser grid samples the same mountain', () => {
    const coarse = buildTerrain(49);
    expect(coarse.heights[24 * 49 + 24]).toBe(1);
    expect(coarse.heights[10 * 49 + 30]).toBeCloseTo(terrain.heights[40 * GRID + 120]!, 6);
  });
});

describe('trail', () => {
  it('runs from the trailhead to the summit and never loses height', () => {
    expect(trail.points[0]!.y).toBeCloseTo(TRAILHEAD_HEIGHT * HEIGHT_SCALE, 6);
    expect(trail.points.at(-1)).toMatchObject({ y: HEIGHT_SCALE });
    expect(Math.hypot(trail.points.at(-1)!.x, trail.points.at(-1)!.z)).toBeLessThan(0.02);
    for (let i = 1; i < trail.points.length; i++) expect(trail.points[i]!.y).toBeGreaterThan(trail.points[i - 1]!.y);
  });

  it('stays on the surface and on the front face', () => {
    for (const p of trail.points) {
      expect(onGround(p)).toBe(true);
      expect(p.z).toBeGreaterThan(-0.05);
    }
  });

  it('switches back several times', () => {
    expect(turnPositions(trail.points).length).toBeGreaterThanOrEqual(5);
  });

  it('puts the hiker at the build height for any progress', () => {
    for (const p of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      expect(trailPoint(trail, p).y).toBeCloseTo(hikerHeight(p) * HEIGHT_SCALE, 3);
      if (p >= 0.03) expect(buildHeight(p)).toBeCloseTo(hikerHeight(p), 9);
    }
    expect(hikerHeight(0)).toBe(TRAILHEAD_HEIGHT);
    expect(buildHeight(0)).toBe(0); // nothing is built at the start
    expect(buildHeight(1)).toBe(1);
    expect(buildHeight(-4)).toBe(0);
    let previous = -1;
    for (let p = 0; p <= 1.0001; p += 0.005) {
      expect(buildHeight(p)).toBeGreaterThanOrEqual(previous);
      previous = buildHeight(p);
    }
    expect(trailPoint(trail, 9)).toEqual(trailPoint(trail, 1));
  });

  it('path-length interpolation round-trips and gives an even pace', () => {
    expect(trailLengthAt(trail, 0)).toBe(0);
    expect(trailLengthAt(trail, 1)).toBeCloseTo(trail.length, 6);
    expect(trail.length).toBeGreaterThan(1.5);
    for (const p of [0, 0.13, 0.5, 0.77, 1]) expect(progressAtLength(trail, trailLengthAt(trail, p))).toBeCloseTo(p, 4);
    expect(progressAtLength(trail, -1)).toBe(0);
    expect(progressAtLength(trail, Number.NaN)).toBe(0);
    expect(progressAtLength(trail, 99)).toBe(1);
    const a = trailPoint(trail, progressAtLength(trail, 0.8));
    const b = trailPoint(trail, progressAtLength(trail, 0.82));
    expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeCloseTo(0.02, 2);
  });

  it('finds where a bearing reaches a height', () => {
    expect(radiusAtHeight(terrain, 0, 1)).toBeLessThan(0.01);
    const r = radiusAtHeight(terrain, 0.3, 0.5);
    expect(sampleHeight(terrain, r * Math.sin(0.3), r * Math.cos(0.3))).toBeCloseTo(0.5, 2);
    expect(radiusAtHeight(terrain, 0, 0.001)).toBeGreaterThan(RADIUS * 0.8);
  });
});

describe('descent', () => {
  it.each([0.05, 0.3, 0.6, 1])('from %f starts at the hiker, ends on the valley floor, stays on the surface', (p) => {
    const line = descentLine(terrain, p);
    const start = trailPoint(trail, p);
    expect(Math.hypot(line[0]!.x - start.x, line[0]!.y - start.y, line[0]!.z - start.z)).toBeLessThan(0.02);
    expect(line.at(-1)!.y).toBeCloseTo(TRAILHEAD_HEIGHT * HEIGHT_SCALE, 6);
    for (let i = 0; i < line.length; i++) {
      expect(onGround(line[i]!)).toBe(true);
      if (i > 0) expect(line[i]!.y).toBeLessThanOrEqual(line[i - 1]!.y);
    }
    expect(line).toEqual(descentLine(terrain, p));
  });

  it('carves more turns on a longer run', () => {
    expect(turnPositions(descentLine(terrain, 1)).length).toBeGreaterThanOrEqual(8);
    expect(turnPositions(descentLine(terrain, 0.15)).length).toBeLessThanOrEqual(3);
    for (const t of turnPositions(descentLine(terrain, 1))) expect(t > 0 && t < 1).toBe(true);
  });

  it('interpolates along a line', () => {
    const line = [{ x: 0, y: 0, z: 0 }, { x: 2, y: 4, z: 6 }];
    expect(pointAlong3(line, 0.5)).toEqual({ x: 1, y: 2, z: 3 });
    expect(pointAlong3(line, 7)).toEqual({ x: 2, y: 4, z: 6 });
    expect(pointAlong3([], 0.5)).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('things on the mountain', () => {
  it('pitches the three camps at their heights, on the surface, clear of the trail', () => {
    const camps = campSites(terrain);
    expect(camps.map((c) => c.name)).toEqual(['Base Camp', 'High Camp', 'The Ridge']);
    for (const camp of camps) {
      expect(camp.y).toBeCloseTo(hikerHeight(camp.at) * HEIGHT_SCALE, 6);
      expect(onGround(camp)).toBe(true);
      const hiker = trailPoint(trail, camp.at);
      expect(Math.hypot(camp.x - hiker.x, camp.z - hiker.z)).toBeGreaterThan(0.03);
    }
  });

  it('plants trees below the tree line, thinning and shrinking with height', () => {
    const trees = treeSites(terrain);
    expect(trees.length).toBeGreaterThan(120);
    expect(trees.length).toBeLessThan(600);
    expect(treeSites(terrain)).toBe(trees);
    for (const tree of trees) {
      expect(tree.h).toBeLessThanOrEqual(TREE_LINE);
      expect(tree.h).toBeGreaterThan(0);
      expect(Math.max(Math.abs(tree.x), Math.abs(tree.z))).toBeLessThanOrEqual(1);
      expect(tree.y).toBeCloseTo(tree.h * HEIGHT_SCALE, 6);
    }
    const low = trees.filter((t) => t.h < TREE_LINE / 2);
    const high = trees.filter((t) => t.h >= TREE_LINE / 2);
    expect(low.length).toBeGreaterThan(high.length * 1.5);
    const mean = (list: typeof trees) => list.reduce((n, t) => n + t.size, 0) / Math.max(1, list.length);
    expect(mean(low)).toBeGreaterThan(mean(high));
    expect(TREE_LINE).toBeLessThan(SNOW_LINE);
  });

  it('traces contour lines at the requested heights, on the surface', () => {
    const lines = contourLines(terrain, CONTOUR_LEVELS);
    expect(lines.map((l) => l.level)).toEqual([...CONTOUR_LEVELS]);
    for (const line of lines) {
      expect(line.rings.length).toBeGreaterThan(0);
      for (const ring of line.rings) {
        for (const p of ring) {
          expect(p.y).toBeCloseTo(line.level * HEIGHT_SCALE, 6);
          expect(Math.abs(sampleHeight(terrain, p.x, p.z) - line.level)).toBeLessThan(0.05);
        }
      }
    }
    // Higher lines are shorter: the mountain narrows.
    const count = (level: number) => lines.find((l) => l.level === level)!.rings.reduce((n, r) => n + r.length, 0);
    expect(count(0.16)).toBeGreaterThan(count(0.8));
  });
});
