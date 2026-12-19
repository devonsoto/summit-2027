import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VIEW, PITCH_MAX, PITCH_MIN, clampPitch, gridOrder, makeCamera, normaliseYaw, project, sanitiseView,
  towardsCamera, yawDelta,
} from './project3d';
import { HEIGHT_SCALE, RADIUS } from './terrain';

const cam = (yaw: number, pitch = DEFAULT_VIEW.pitch) => makeCamera({ yaw, pitch }, 1200, 450);

describe('view angle', () => {
  it('wraps yaw and clamps pitch', () => {
    expect(normaliseYaw(0)).toBe(0);
    expect(normaliseYaw(-Math.PI / 2)).toBeCloseTo(Math.PI * 1.5);
    expect(normaliseYaw(Math.PI * 5)).toBeCloseTo(Math.PI);
    expect(normaliseYaw(Number.NaN)).toBe(0);
    expect(clampPitch(-3)).toBe(PITCH_MIN);
    expect(clampPitch(3)).toBe(PITCH_MAX);
    expect(clampPitch(Number.NaN)).toBe(DEFAULT_VIEW.pitch);
  });

  it('accepts a stored view only when it is two finite numbers', () => {
    expect(sanitiseView({ yaw: 7, pitch: 0.4 })).toEqual({ yaw: 7 - Math.PI * 2, pitch: 0.4 });
    expect(sanitiseView({ yaw: 1, pitch: 99 })).toEqual({ yaw: 1, pitch: PITCH_MAX });
    for (const bad of [null, undefined, 3, 'x', {}, { yaw: 1 }, { yaw: '1', pitch: 0.3 }, { yaw: Infinity, pitch: 0.3 }, []]) {
      expect(sanitiseView(bad)).toBeNull();
    }
  });

  it('finds the shortest turn between two angles', () => {
    expect(yawDelta(0.1, 0.3)).toBeCloseTo(0.2);
    expect(yawDelta(0.1, Math.PI * 2 - 0.1)).toBeCloseTo(-0.2);
    expect(yawDelta(6, 0.2)).toBeCloseTo(0.2 + Math.PI * 2 - 6);
    expect(Math.abs(yawDelta(0, Math.PI))).toBeCloseTo(Math.PI);
  });
});

describe('projection', () => {
  it('puts the origin at the camera anchor and the summit straight above it', () => {
    const c = cam(0);
    expect(project(c, 0, 0, 0)).toMatchObject({ sx: c.cx, sy: c.cy, depth: 0, k: 1 });
    const summit = project(c, 0, HEIGHT_SCALE, 0);
    expect(summit.sx).toBeCloseTo(c.cx);
    expect(summit.sy).toBeLessThan(c.cy);
  });

  it('frames the peak: about three quarters of the height, never clipped, from every angle and tilt', () => {
    for (const [width, height] of [[1200, 450], [1280, 460], [390, 250], [820, 300]] as const) {
      for (const pitch of [PITCH_MIN, DEFAULT_VIEW.pitch, PITCH_MAX]) {
        for (let yaw = 0; yaw < 6.3; yaw += 0.7) {
          const c = makeCamera({ yaw, pitch }, width, height);
          const summit = project(c, 0, HEIGHT_SCALE, 0);
          const flagTop = summit.sy - 36 * (c.scale / 400) * summit.k;
          expect(flagTop).toBeGreaterThan(2);
          // Room for the hiker (about 52 scene units tall at this scale) standing on the summit.
          expect(summit.sy - 34 * Math.max(0.8, (c.scale / 400) * 1.55) * summit.k).toBeGreaterThan(0);
          expect(summit.sx).toBeCloseTo(width / 2);
          for (let a = 0; a < 6.3; a += 0.4) {
            const p = project(c, RADIUS * Math.sin(a), 0, RADIUS * Math.cos(a));
            expect(p.sx).toBeGreaterThan(-1);
            expect(p.sx).toBeLessThan(width + 1);
          }
        }
      }
      const c = makeCamera(DEFAULT_VIEW, width, height);
      const tall = c.cy - project(c, 0, HEIGHT_SCALE, 0).sy;
      if (width / height > 2) expect(tall / height).toBeGreaterThan(0.68);
      // The trailhead, where the hiker starts, is inside the picture at every tilt.
      for (const pitch of [PITCH_MIN, DEFAULT_VIEW.pitch, PITCH_MAX]) {
        const feet = project(makeCamera({ yaw: 0, pitch }, width, height), 0, 0.05 * HEIGHT_SCALE, 0.6 * RADIUS);
        expect(feet.sy).toBeLessThan(height - 4);
      }
      expect(tall / height).toBeLessThan(0.82);
    }
  });

  it('near things are lower on screen, larger, and have greater depth', () => {
    const c = cam(0);
    const near = project(c, 0, 0, 0.8);
    const far = project(c, 0, 0, -0.8);
    expect(near.depth).toBeGreaterThan(far.depth);
    expect(near.sy).toBeGreaterThan(far.sy);
    expect(near.k).toBeGreaterThan(1);
    expect(far.k).toBeLessThan(1);
    expect(towardsCamera(c, 0, 0.8)).toBeGreaterThan(towardsCamera(c, 0, -0.8));
  });

  it('turning by a quarter brings the +x side to the front, and a full turn changes nothing', () => {
    const quarter = cam(Math.PI / 2);
    expect(towardsCamera(quarter, 0.8, 0)).toBeCloseTo(0.8);
    const a = project(cam(0.4), 0.3, 0.2, -0.5);
    const b = project(cam(0.4 + Math.PI * 2), 0.3, 0.2, -0.5);
    expect(b.sx).toBeCloseTo(a.sx, 6);
    expect(b.sy).toBeCloseTo(a.sy, 6);
  });

  it('a steeper pitch shows more of the ground plane', () => {
    const low = project(cam(0, PITCH_MIN), 0, 0, 0.8).sy - project(cam(0, PITCH_MIN), 0, 0, -0.8).sy;
    const high = project(cam(0, PITCH_MAX), 0, 0, 0.8).sy - project(cam(0, PITCH_MAX), 0, 0, -0.8).sy;
    expect(high).toBeGreaterThan(low * 2);
  });

  it('scales with the viewport; zooming grows the mountain downward and keeps the summit in place', () => {
    expect(makeCamera(DEFAULT_VIEW, 390, 250).scale).toBeLessThan(makeCamera(DEFAULT_VIEW, 1200, 450).scale);
    const plain = makeCamera(DEFAULT_VIEW, 1200, 450);
    const zoomed = makeCamera(DEFAULT_VIEW, 1200, 450, 1.1);
    expect(zoomed.scale).toBeCloseTo(plain.scale * 1.1);
    const a = project(plain, 0, HEIGHT_SCALE, 0).sy;
    const b = project(zoomed, 0, HEIGHT_SCALE, 0).sy;
    expect(Math.abs(a - b)).toBeLessThan(8);
    expect(zoomed.cy).toBeGreaterThan(plain.cy);
  });
});

describe('painter order', () => {
  it('always walks each grid axis from far to near', () => {
    for (let yaw = 0.05; yaw < 6.28; yaw += 0.21) {
      const c = cam(yaw);
      const order = gridOrder(yaw);
      // A step along +x (or +z) in the drawing direction must move towards the camera.
      const stepX = towardsCamera(c, order.iAscending ? 1 : -1, 0);
      const stepZ = towardsCamera(c, 0, order.jAscending ? 1 : -1);
      expect(stepX).toBeGreaterThanOrEqual(0);
      expect(stepZ).toBeGreaterThanOrEqual(0);
    }
    expect(gridOrder(0)).toEqual({ iAscending: true, jAscending: true, outer: 'j' });
    expect(gridOrder(Math.PI)).toMatchObject({ jAscending: false, outer: 'j' });
    // Side-on, depth runs along x, so x must be the outer loop (whole far slices before near ones).
    expect(gridOrder(Math.PI / 2)).toMatchObject({ iAscending: true, outer: 'i' });
    expect(gridOrder(Math.PI * 1.5)).toMatchObject({ iAscending: false, outer: 'i' });
    expect(gridOrder(0.7).outer).toBe('j');
    expect(gridOrder(0.9).outer).toBe('i');
  });
});
