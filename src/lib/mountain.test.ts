import { describe, expect, it } from 'vitest';
import { curveLinear } from 'd3-shape';
import {
  LEFT_EDGE, RIGHT_EDGE, SCENE, TRAIL, TRAIL_LENGTH, TRAIL_PATH, builtY, descentLine, flatten, leftEdgeAt,
  pathThrough, pointAlong, rightEdgeAt, seeded, silhouette, trailLengthAt, trailPointAtLength, trailPosition,
  trailUpTo, turnIndices,
} from './mountain';

describe('mountain geometry', () => {
  it('edges run from the summit to the base', () => {
    for (const edge of [LEFT_EDGE, RIGHT_EDGE]) {
      expect(edge[0]).toEqual({ x: SCENE.summitX, y: SCENE.summitY });
      expect(edge.at(-1)?.y).toBe(SCENE.baseY);
      for (let i = 1; i < edge.length; i++) expect(edge[i]!.y).toBeGreaterThan(edge[i - 1]!.y);
    }
    expect(silhouette()).toHaveLength(LEFT_EDGE.length + RIGHT_EDGE.length - 1);
  });

  it('the trail climbs all the way and stays on the mountain', () => {
    expect(TRAIL[0]?.y).toBe(SCENE.baseY);
    expect(TRAIL.at(-1)).toEqual({ x: SCENE.summitX, y: SCENE.summitY });
    for (let i = 1; i < TRAIL.length; i++) expect(TRAIL[i]!.y).toBeLessThan(TRAIL[i - 1]!.y);
    for (let p = 0; p <= 1; p += 0.01) {
      const pos = trailPosition(p);
      expect(pos.x).toBeGreaterThanOrEqual(leftEdgeAt(pos.y) - 0.001);
      expect(pos.x).toBeLessThanOrEqual(rightEdgeAt(pos.y) + 0.001);
    }
  });

  it('the walked trail passes through every corner and never loses height', () => {
    for (const corner of TRAIL) {
      expect(TRAIL_PATH.some((p) => Math.abs(p.x - corner.x) < 0.01 && Math.abs(p.y - corner.y) < 0.01)).toBe(true);
    }
    for (let i = 1; i < TRAIL_PATH.length; i++) expect(TRAIL_PATH[i]!.y).toBeLessThanOrEqual(TRAIL_PATH[i - 1]!.y);
    for (const p of TRAIL_PATH) {
      expect(p.x).toBeGreaterThanOrEqual(leftEdgeAt(p.y) - 0.001);
      expect(p.x).toBeLessThanOrEqual(rightEdgeAt(p.y) + 0.001);
    }
  });

  it('path-length interpolation covers the whole trail at an even pace', () => {
    expect(TRAIL_LENGTH).toBeGreaterThan(900);
    expect(trailLengthAt(0)).toBe(0);
    expect(trailLengthAt(1)).toBeCloseTo(TRAIL_LENGTH);
    expect(trailPointAtLength(0)).toMatchObject({ x: 430, y: 400 });
    expect(trailPointAtLength(TRAIL_LENGTH)).toMatchObject({ x: 600, y: 70 });
    expect(trailPointAtLength(-5)).toMatchObject({ x: 430, y: 400 });
    expect(trailPointAtLength(Number.NaN)).toMatchObject({ x: 430, y: 400 });
    let previous = -1;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const s = trailLengthAt(p);
      expect(s).toBeGreaterThan(previous);
      previous = s;
      const viaLength = trailPointAtLength(s);
      const viaHeight = trailPosition(p);
      expect(viaLength.x).toBeCloseTo(viaHeight.x, 3);
      expect(viaLength.y).toBeCloseTo(viaHeight.y, 3);
    }
    // Equal distances give equal steps along the path.
    const a = trailPointAtLength(300);
    const b = trailPointAtLength(301);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(1, 1);
  });

  it('is deterministic: the seeded generator and the edges are the same every time', () => {
    const one = seeded(2027);
    const two = seeded(2027);
    const first = Array.from({ length: 5 }, () => one());
    expect(Array.from({ length: 5 }, () => two())).toEqual(first);
    expect(first.every((n) => n >= 0 && n < 1)).toBe(true);
    expect(new Set(first).size).toBe(5);
    expect(seeded(1)()).not.toBe(seeded(2)());
    expect(LEFT_EDGE.length).toBeGreaterThan(20);
  });

  it('flatten and pathThrough agree with a straight line', () => {
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 5 }];
    expect(flatten(pts, curveLinear)).toEqual(pts);
    expect(pathThrough(pts, curveLinear)).toBe('M0,0L10,5');
  });

  it('maps progress to the build line', () => {
    expect(builtY(0)).toBe(SCENE.baseY);
    expect(builtY(1)).toBe(SCENE.summitY);
    expect(builtY(0.5)).toBe((SCENE.baseY + SCENE.summitY) / 2);
    expect(builtY(-3)).toBe(SCENE.baseY);
    expect(builtY(7)).toBe(SCENE.summitY);
    expect(builtY(Number.NaN)).toBe(SCENE.baseY);
  });

  it('puts the hiker at the trailhead at 0% and on the summit at 100%', () => {
    expect(trailPosition(0)).toMatchObject({ x: 430, y: 400 });
    expect(trailPosition(1)).toMatchObject({ x: 600, y: 70 });
  });

  it('moves the hiker steadily upward as progress grows', () => {
    let previous = trailPosition(0).y;
    for (let p = 0.01; p <= 1.0001; p += 0.01) {
      const y = trailPosition(p).y;
      expect(y).toBeLessThan(previous);
      previous = y;
    }
  });

  it('trailUpTo ends where the hiker stands', () => {
    const pos = trailPosition(0.4);
    const built = trailUpTo(0.4);
    expect(built[0]).toEqual(TRAIL_PATH[0]);
    expect(built.at(-1)).toEqual({ x: pos.x, y: pos.y });
    expect(trailUpTo(1)).toHaveLength(TRAIL_PATH.length);
    expect(trailUpTo(0)).toHaveLength(1);
  });
});

describe('descentLine', () => {
  it.each([0, 0.02, 0.25, 0.5, 0.8, 1])('from %f starts at the hiker, ends at the base, stays inside', (p) => {
    const start = trailPosition(p);
    const line = descentLine(p);
    expect(line).toEqual(descentLine(p));
    expect(line[0]!.y).toBeCloseTo(start.y);
    expect(line[0]!.x).toBeCloseTo(start.x, 0);
    expect(line.at(-1)!.y).toBeCloseTo(SCENE.baseY);
    for (let i = 0; i < line.length; i++) {
      const pt = line[i]!;
      expect(pt.x).toBeGreaterThanOrEqual(leftEdgeAt(pt.y) - 0.001);
      expect(pt.x).toBeLessThanOrEqual(rightEdgeAt(pt.y) + 0.001);
      if (i > 0) expect(pt.y).toBeGreaterThanOrEqual(line[i - 1]!.y);
      expect(Number.isFinite(pt.x) && Number.isFinite(pt.y)).toBe(true);
    }
  });

  it('carves: a full descent has several turns, a short one has few', () => {
    expect(turnIndices(descentLine(1)).length).toBeGreaterThanOrEqual(5);
    expect(turnIndices(descentLine(0.1)).length).toBeLessThanOrEqual(2);
    expect(turnIndices([{ x: 0, y: 0 }, { x: 5, y: 1 }, { x: 2, y: 2 }, { x: 6, y: 3 }])).toEqual([1, 2]);
  });
});

describe('pointAlong', () => {
  const line = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
  it('interpolates and reports heading', () => {
    expect(pointAlong(line, 0)).toMatchObject({ x: 0, y: 0, angle: 0 });
    expect(pointAlong(line, 0.25)).toMatchObject({ x: 5, y: 0 });
    expect(pointAlong(line, 1)).toMatchObject({ x: 10, y: 10, angle: 90 });
    expect(pointAlong(line, 5)).toMatchObject({ x: 10, y: 10 });
  });
  it('copes with degenerate input', () => {
    expect(pointAlong([], 0.5)).toEqual({ x: 0, y: 0, angle: 0 });
    expect(pointAlong([{ x: 3, y: 4 }], 0.5)).toEqual({ x: 3, y: 4, angle: 0 });
  });
});
