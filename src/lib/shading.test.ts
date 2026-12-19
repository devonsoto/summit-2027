import { describe, expect, it } from 'vitest';
import { forestCover, groundColor, hazeMix, mixColor, parseColor, sampleShade, shadeTerrain, shadeTerrainSteps, snowCover, sunFor, tone } from './shading';
import type { Rgb } from './shading';
import { skyFor } from './sky';
import { OUTER_HALF, RADIUS, SNOW_LINE, TREE_LINE, buildTerrain } from './terrain';

const terrain = buildTerrain(97);
const brightness = (rgb: ArrayLike<number>, k = 0) => rgb[k * 3]! + rgb[k * 3 + 1]! + rgb[k * 3 + 2]!;

describe('sunFor', () => {
  it('gives a unit direction above the horizon for any progress', () => {
    for (const p of [0, 0.3, 0.7, 1, -2, 5, Number.NaN]) {
      const sun = sunFor(p);
      expect(Math.hypot(...sun.dir)).toBeCloseTo(1, 6);
      expect(sun.dir[1]).toBeGreaterThan(0.2);
    }
  });

  it('moves from a high cool moon to a low warm sun, with blue light filling the shade', () => {
    const night = sunFor(0);
    const dawn = sunFor(1);
    expect(night.warmth).toBe(0);
    expect(dawn.warmth).toBe(1);
    expect(dawn.dir[1]).toBeLessThan(night.dir[1]);
    expect(night.color[2]).toBeGreaterThan(night.color[0]); // moonlight is blue
    expect(dawn.color[0]).toBeGreaterThan(dawn.color[2]); // sunrise is warm
    expect(dawn.color[0]).toBeGreaterThan(night.color[0]);
    expect(dawn.ambient[2]).toBeGreaterThan(dawn.ambient[0]); // shade is cool
  });
});

describe('ground', () => {
  it('is snow wherever the slope can hold it, and bare rock on cliffs', () => {
    expect(snowCover(0.95, 0.95)).toBeGreaterThan(0.9);
    expect(snowCover(0, 1)).toBeGreaterThan(0.9);
    expect(snowCover(0.15, 0.3)).toBeLessThan(0.1);
    expect(brightness(groundColor(0.8, 0.98))).toBeGreaterThan(brightness(groundColor(0.8, 0.05)) + 150);
    const rock = groundColor(0.5, 0.02);
    expect(rock[2]).toBeGreaterThan(rock[0]); // slate: blue over red
  });

  it('clings to steeper ground higher up', () => {
    expect(snowCover(SNOW_LINE, 0.95)).toBeGreaterThan(snowCover(SNOW_LINE, 0.4));
    expect(snowCover(0.95, 0.5, 0.1, 0.1)).toBeGreaterThan(snowCover(0.2, 0.5, 0.1, 0.1));
    for (const h of [0, 0.2, 0.5, 0.8, 1]) for (const ny of [0.2, 0.6, 0.9, 1]) {
      const cover = snowCover(h, ny, 0.3, -0.2);
      expect(cover).toBeGreaterThanOrEqual(0);
      expect(cover).toBeLessThanOrEqual(1);
    }
  });

  it('grows forest only on gentle ground below the tree line', () => {
    let some = 0;
    for (let x = -2; x <= 2; x += 0.1) for (let z = -2; z <= 2; z += 0.1) {
      expect(forestCover(TREE_LINE + 0.01, 1, x, z)).toBe(0);
      expect(forestCover(0.1, 0.5, x, z)).toBe(0);
      const f = forestCover(0.05, 1, x, z);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThanOrEqual(1);
      if (f > 0.5) some++;
    }
    expect(some).toBeGreaterThan(100);
    expect(some).toBeLessThan(1400);
  });
});

describe('shadeTerrain', () => {
  const sun = sunFor(0.7);
  const shaded = shadeTerrain(terrain, sun);
  const cells = 96;
  const centre = (i: number) => -1 + ((i + 0.5) * 2) / cells;

  it('colours every cell and is deterministic', () => {
    expect(shaded.cells).toBe(cells);
    expect(shaded.rgb).toHaveLength(cells * cells * 3);
    expect(shaded.blueprint).toHaveLength(cells * cells * 3);
    expect(Array.from(shadeTerrain(terrain, sun).rgb)).toEqual(Array.from(shaded.rgb));
    expect(shaded.height.every((h) => h >= 0 && h <= 1)).toBe(true);
    expect(shaded.direct.every((l) => l >= 0 && l <= 1.0001)).toBe(true);
  });

  it('marks which cells belong to the mountain itself', () => {
    const mid = (cells / 2) * cells + cells / 2;
    expect(shaded.inside[mid]).toBe(1);
    expect(shaded.inside[0]).toBe(0);
    const count = shaded.inside.reduce((n, v) => n + v, 0);
    expect(count / (cells * cells)).toBeCloseTo((Math.PI * RADIUS * RADIUS) / 4, 1);
  });

  it('gives the same result when run in slices', () => {
    const steps = shadeTerrainSteps(buildTerrain(49), sun);
    let pauses = 0;
    let result = steps.next();
    while (!result.done) {
      pauses++;
      result = steps.next();
    }
    expect(pauses).toBeGreaterThan(3);
    expect(Array.from(result.value.rgb)).toEqual(Array.from(shadeTerrain(buildTerrain(49), sun).rgb));
  });

  it('lights the side facing the sun more than the side facing away', () => {
    let lit = 0;
    let dark = 0;
    for (let j = 0; j < cells; j++) {
      for (let i = 0; i < cells; i++) {
        const h = shaded.height[j * cells + i]!;
        if (h < 0.2 || h > 0.8) continue;
        const facing = centre(i) * sun.dir[0] + centre(j) * sun.dir[2];
        if (facing > 0.12) lit += shaded.direct[j * cells + i]!;
        if (facing < -0.12) dark += shaded.direct[j * cells + i]!;
      }
    }
    expect(lit).toBeGreaterThan(dark * 2);
  });

  it('casts a shadow: some ground beyond the peak gets no direct light at sunrise', () => {
    const low = shadeTerrain(terrain, sunFor(1));
    const shadowed = Array.from(low.direct).filter((l, k) => l < 0.1 && low.height[k]! < 0.5).length;
    expect(shadowed).toBeGreaterThan(150);
  });

  it('shade is cooler than sunlight on snow', () => {
    // Compare the blue-to-red balance of the brightest and the darkest snowy cells high on the mountain.
    let sunlit: number[] | null = null;
    let shady: number[] | null = null;
    for (let k = 0; k < cells * cells; k++) {
      if (shaded.height[k]! < 0.3 || shaded.inside[k] === 0) continue;
      const cell = [shaded.rgb[k * 3]!, shaded.rgb[k * 3 + 1]!, shaded.rgb[k * 3 + 2]!];
      if (shaded.direct[k]! > 0.75 && (!sunlit || brightness(cell) > brightness(sunlit))) sunlit = cell;
      if (shaded.direct[k]! < 0.1 && (!shady || brightness(cell) > brightness(shady))) shady = cell;
    }
    expect(sunlit && shady).toBeTruthy();
    expect(sunlit![0]! - sunlit![2]!).toBeGreaterThan(shady![0]! - shady![2]!);
    expect(brightness(sunlit!)).toBeGreaterThan(brightness(shady!) * 1.2);
  });

  it('is brighter at sunrise than at night', () => {
    const total = (p: number) => shadeTerrain(terrain, sunFor(p)).rgb.reduce((n, v) => n + v, 0);
    expect(total(1)).toBeGreaterThan(total(0) * 1.15);
  });

  it('joins the wider landscape without a seam: border nodes take the landscape\'s colours', () => {
    const outerTerrain = buildTerrain(49, OUTER_HALF);
    const around = { terrain: outerTerrain, shaded: shadeTerrain(outerTerrain, sun) };
    const joined = shadeTerrain(terrain, sun, around);
    const out: Rgb = [0, 0, 0];
    for (const [i, j] of [[0, 0], [96, 40], [13, 96], [0, 77]] as const) {
      sampleShade(outerTerrain, around.shaded, -1 + i / 48, -1 + j / 48, out);
      for (let c = 0; c < 3; c++) expect(joined.nodeRgb[(j * 97 + i) * 3 + c]!).toBeCloseTo(out[c]!, 3);
    }
    // Well inside, nothing changes.
    const k = (48 * 97 + 48) * 3;
    expect(joined.nodeRgb[k]).toBe(shaded.nodeRgb[k]);
  });
});

describe('tone', () => {
  it('is linear in the mid-tones, rolls off towards white, and never exceeds it', () => {
    expect(tone(0)).toBe(0);
    expect(tone(0.5)).toBeCloseTo(127.5);
    expect(tone(-1)).toBe(0);
    let previous = -1;
    for (let v = 0; v <= 4; v += 0.05) {
      const t = tone(v);
      expect(t).toBeGreaterThan(previous);
      expect(t).toBeLessThanOrEqual(255);
      previous = t;
    }
    expect(tone(1)).toBeLessThan(250);
    expect(tone(3)).toBeGreaterThan(250);
  });
});

describe('colour helpers', () => {
  it('parses, mixes and hazes', () => {
    expect(parseColor('#ff8000')).toEqual([255, 128, 0]);
    expect(parseColor('rgb(1, 2, 3)')).toEqual([1, 2, 3]);
    expect(mixColor('#000000', '#ffffff', 0.5)).toEqual([128, 128, 128]);
    expect(hazeMix([0, 0, 0], [100, 100, 100], 0.25)).toEqual([25, 25, 25]);
    expect(hazeMix([10, 20, 30], [100, 100, 100], 7)).toEqual([100, 100, 100]);
    expect(parseColor(skyFor(0.5).haze)).toHaveLength(3);
  });
});
