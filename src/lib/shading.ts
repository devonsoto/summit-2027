/**
 * Light and colour for the terrain: where the sun is for a given time of day,
 * how much of it reaches the ground (hillshade, cast shadow, occlusion), and
 * what the ground is made of there (snow, rock, forest). Pure functions.
 */
import { interpolateLab, interpolateRgb } from 'd3-interpolate';
import { scaleLinear } from 'd3-scale';
import { clamp01, lerp, makeNoise, smoothstep } from './random';
import { HEIGHT_SCALE, RADIUS, SNOW_LINE, TREE_LINE, forestDensity } from './terrain';
import type { Terrain } from './terrain';

export type Rgb = [number, number, number];

const toRgb = (color: string): Rgb => {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  const hex = color.replace('#', '');
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
};

export interface Sun {
  /** Unit vector from the ground towards the light. */
  dir: [number, number, number];
  /** Colour of direct light, each channel 0–1 (already scaled by its strength). */
  color: Rgb;
  /** Colour of light from the sky, each channel 0–1 (already scaled by its strength). */
  ambient: Rgb;
  /** 0 = moonlight, 1 = sunrise. Drives the alpenglow. */
  warmth: number;
}

/** Direct light: a cool moon giving way to a warm, low sun (Lab-interpolated so the mid-point is not muddy). */
const directRamp = scaleLinear<string>().domain([0, 0.55, 1]).range(['#9fb6f2', '#ffd9c2', '#ffd2a0']).interpolate(interpolateLab).clamp(true);
/** Light from the sky, which fills the shadows: deep blue at night, a clearer blue by morning. */
const skyRamp = scaleLinear<string>().domain([0, 1]).range(['#2b4288', '#8ea6dc']).interpolate(interpolateLab).clamp(true);

/**
 * The light for a progress of 0–1. At night a cool moon stands fairly high;
 * as the plan is completed it gives way to a low, warm sun on the same side.
 */
export function sunFor(progress: number): Sun {
  const p = clamp01(progress);
  const warmth = p * p * (3 - 2 * p);
  const elevation = lerp(0.8, 0.4, warmth);
  // The light comes from the front-left, so the trail face is lit and the right-hand faces fall into shade.
  const azimuth = -1.05;
  const horizontal = Math.cos(elevation);
  const strength = lerp(0.66, 0.98, warmth);
  const fill = lerp(0.95, 0.9, warmth);
  const direct = toRgb(directRamp(warmth));
  const sky = toRgb(skyRamp(warmth));
  return {
    dir: [Math.sin(azimuth) * horizontal, Math.sin(elevation), Math.cos(azimuth) * horizontal],
    color: [0, 1, 2].map((c) => (direct[c]! / 255) * strength) as Rgb,
    ambient: [0, 1, 2].map((c) => (sky[c]! / 255) * fill) as Rgb,
    warmth,
  };
}

/** Bare rock by height: dark slate low down, paler towards the top (Lab-interpolated). */
const rockRamp = scaleLinear<string>()
  .domain([0, TREE_LINE, SNOW_LINE, 1])
  .range(['#454f69', '#58617d', '#6d7692', '#8990a7'])
  .interpolate(interpolateLab)
  .clamp(true);
/** The ramp sampled once into a table: parsing a colour string for every node of a big grid is slow. */
const ROCK: Rgb[] = Array.from({ length: 256 }, (_, i) => toRgb(rockRamp(i / 255)));
const SNOW = toRgb('#f8f6f1');
const FOREST = toRgb('#1f3a33');
const patchNoise = makeNoise(77);

/**
 * How much of the ground is snow, 0–1. It is a winter mountain: snow lies on
 * everything that is not too steep to hold it, and clings to steeper ground
 * the higher you go, so the summit pyramid is white with dark rock showing
 * through on its steepest faces.
 */
export function snowCover(height: number, normalY: number, x = 0, z = 0): number {
  const ragged = (patchNoise(x * 7, z * 7) - 0.5) * 0.14;
  const cling = 0.34 * smoothstep(0.2, 0.9, height);
  return smoothstep(0.42 - cling, 0.64 - cling, normalY + ragged);
}

/** How much of the ground is under trees, 0–1: forest patches on gentle ground below the tree line. */
export function forestCover(height: number, normalY: number, x = 0, z = 0): number {
  return forestDensity(x, z) * smoothstep(TREE_LINE, TREE_LINE - 0.14, height) * smoothstep(0.62, 0.85, normalY);
}

/** Unlit surface colour (albedo) of the ground. */
export function groundColor(height: number, normalY: number, x = 0, z = 0): Rgb {
  const rock = ROCK[Math.max(0, Math.min(255, Math.round(height * 255)))]!;
  // Strata: faint alternating bands of harder and softer rock.
  const band = 1 + 0.08 * Math.sin(height * Math.PI * 2 * 13);
  const snow = snowCover(height, normalY, x, z);
  const forest = forestCover(height, normalY, x, z) * 0.7;
  return [0, 1, 2].map((c) => lerp(lerp(rock[c]! * band, SNOW[c]!, snow), FOREST[c]!, forest)) as Rgb;
}

export interface ShadedTerrain {
  /** Cells per side (nodes - 1). */
  cells: number;
  /** r, g, b per cell, 0–255. */
  rgb: Uint8ClampedArray;
  /** Mean height (0–1) of each cell. */
  height: Float32Array;
  /** Direct light reaching each cell after hillshade and cast shadow, 0–1. */
  direct: Float32Array;
  /** r, g, b per node, 0–255 (cells are the average of their corners). */
  nodeRgb: Float32Array;
  /** r, g, b per cell for ground that is not built yet: the same relief drawn as a blueprint. */
  blueprint: Uint8ClampedArray;
  /** 1 where the cell is part of the mountain itself, 0 where it is the landscape around it. */
  inside: Uint8Array;
}

/** Share of direct light left after the terrain between a node and the sun is taken into account, 0–1. */
function shadowAt(terrain: Terrain, i: number, j: number, sun: Sun): number {
  const { n, heights } = terrain;
  const step = (2 * terrain.half) / (n - 1);
  const horizontal = Math.hypot(sun.dir[0], sun.dir[2]);
  if (horizontal < 1e-6) return 1;
  const dx = sun.dir[0] / horizontal;
  const dz = sun.dir[2] / horizontal;
  const rise = ((sun.dir[1] / horizontal) * step) / HEIGHT_SCALE; // height gained per grid step towards the sun
  const reach = Math.round(n * 0.42);
  let ray = heights[j * n + i]! + 0.006;
  let blocked = 0;
  for (let k = 1; k <= reach; k++) {
    const fi = i + dx * k;
    const fj = j + dz * k;
    if (fi < 0 || fj < 0 || fi > n - 1 || fj > n - 1) break;
    ray += rise;
    if (ray > 1) break;
    const i0 = Math.min(n - 2, Math.floor(fi));
    const j0 = Math.min(n - 2, Math.floor(fj));
    const u = fi - i0;
    const v = fj - j0;
    const h = lerp(lerp(heights[j0 * n + i0]!, heights[j0 * n + i0 + 1]!, u), lerp(heights[(j0 + 1) * n + i0]!, heights[(j0 + 1) * n + i0 + 1]!, u), v);
    blocked = Math.max(blocked, h - ray);
  }
  // A soft edge: the deeper inside the shadow, the darker.
  return 1 - 0.92 * smoothstep(0, 0.05, blocked);
}

/** How enclosed a node is by higher ground around it, as a light multiplier 0.45–1. */
function occlusionAt(terrain: Terrain, i: number, j: number): number {
  const { n, heights } = terrain;
  const world = terrain.half * 2;
  const reach = Math.max(1, Math.round((0.06 / world) * (n - 1)));
  const here = heights[j * n + i]!;
  let above = 0;
  let count = 0;
  for (let ring = 1; ring <= 2; ring++) {
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (di === 0 && dj === 0) continue;
        const ii = Math.max(0, Math.min(n - 1, i + di * reach * ring));
        const jj = Math.max(0, Math.min(n - 1, j + dj * reach * ring));
        above += Math.max(0, heights[jj * n + ii]! - here) / ring;
        count++;
      }
    }
  }
  return 1 - 0.42 * smoothstep(0.004, 0.11, above / count);
}

/** Everything about the surface that does not depend on the light, worked out once per terrain. */
interface Surface {
  albedo: Float32Array;
  snow: Float32Array;
  normal: Float32Array;
  occlusion: Float32Array;
  /** 1 at the border of the mountain's own grid, 0 well inside it: there its colour is handed over to the landscape's. */
  edge: Float32Array;
  blueprint: Uint8ClampedArray;
  inside: Uint8Array;
  height: Float32Array;
}

const BLUEPRINT_DARK = toRgb('#1b2c62');
const BLUEPRINT_LIGHT = toRgb('#4a6cb8');
const BLUEPRINT_LIGHT_DIR = (() => {
  const v = [-0.55, 0.62, 0.56];
  const length = Math.hypot(v[0]!, v[1]!, v[2]!);
  return v.map((c) => c / length);
})();

/** Rows worked on between pauses when shading is run in slices. */
const ROWS_PER_STEP = 6;

const surfaces = new WeakMap<Terrain, Surface>();
function* surfaceSteps(terrain: Terrain): Generator<void, Surface> {
  const hit = surfaces.get(terrain);
  if (hit) return hit;
  const { n, heights, half } = terrain;
  const cells = n - 1;
  const step = (2 * half) / (n - 1);
  const surface: Surface = {
    albedo: new Float32Array(n * n * 3),
    snow: new Float32Array(n * n),
    normal: new Float32Array(n * n * 3),
    occlusion: new Float32Array(n * n),
    edge: new Float32Array(n * n),
    blueprint: new Uint8ClampedArray(cells * cells * 3),
    inside: new Uint8Array(cells * cells),
    height: new Float32Array(cells * cells),
  };
  const at = (i: number, j: number) => heights[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))]!;
  const nodeBlue = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = -half + i * step;
      const z = -half + j * step;
      // Slopes are measured over one and two cells and blended, which keeps ridges crisp without speckle.
      const sx = (((at(i + 1, j) - at(i - 1, j)) / 2) * 0.6 + ((at(i + 2, j) - at(i - 2, j)) / 4) * 0.4) * (HEIGHT_SCALE / step);
      const sz = (((at(i, j + 1) - at(i, j - 1)) / 2) * 0.6 + ((at(i, j + 2) - at(i, j - 2)) / 4) * 0.4) * (HEIGHT_SCALE / step);
      const length = Math.hypot(sx, 1, sz);
      const nx = -sx / length;
      const ny = 1 / length;
      const nz = -sz / length;
      surface.normal[k * 3] = nx;
      surface.normal[k * 3 + 1] = ny;
      surface.normal[k * 3 + 2] = nz;
      const color = groundColor(heights[k]!, ny, x, z);
      surface.albedo[k * 3] = color[0];
      surface.albedo[k * 3 + 1] = color[1];
      surface.albedo[k * 3 + 2] = color[2];
      surface.snow[k] = snowCover(heights[k]!, ny, x, z) * (1 - forestCover(heights[k]!, ny, x, z) * 0.8);
      surface.occlusion[k] = occlusionAt(terrain, i, j);
      surface.edge[k] = smoothstep(0.84, 0.985, Math.max(Math.abs(x), Math.abs(z)) / half);
      nodeBlue[k] = Math.max(0, nx * BLUEPRINT_LIGHT_DIR[0]! + ny * BLUEPRINT_LIGHT_DIR[1]! + nz * BLUEPRINT_LIGHT_DIR[2]!) * surface.occlusion[k]!;
    }
    if (j % ROWS_PER_STEP === ROWS_PER_STEP - 1) yield;
  }
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * n + i;
      const k = j * cells + i;
      surface.height[k] = (heights[a]! + heights[a + 1]! + heights[a + n]! + heights[a + n + 1]!) / 4;
      surface.inside[k] = Math.hypot(-half + (i + 0.5) * step, -half + (j + 0.5) * step) < RADIUS ? 1 : 0;
      const light = smoothstep(0.25, 1, (nodeBlue[a]! + nodeBlue[a + 1]! + nodeBlue[a + n]! + nodeBlue[a + n + 1]!) / 4);
      for (let c = 0; c < 3; c++) surface.blueprint[k * 3 + c] = lerp(BLUEPRINT_DARK[c]!, BLUEPRINT_LIGHT[c]!, light);
    }
  }
  surfaces.set(terrain, surface);
  return surface;
}

/** Brightness of the picture as a whole. */
const EXPOSURE = 1.0;
const KNEE = 0.7;
/** Light (1 = full white) to a 0–255 channel, with a soft shoulder so sunlit snow does not burn out to flat white. */
export function tone(value: number): number {
  const v = Math.max(0, value);
  return 255 * (v <= KNEE ? v : KNEE + (1 - KNEE) * (1 - Math.exp(-(v - KNEE) * 2.2)));
}
/** Alpenglow: sunlit snow turns towards peach when the sun is low. */
const GLOW = [0.22, -0.06, -0.34] as const;

/** Colour of a shaded terrain at any ground position, interpolated between its nodes. */
export function sampleShade(terrain: Terrain, shaded: ShadedTerrain, x: number, z: number, out: Rgb): Rgb {
  const { n, half } = terrain;
  const gx = Math.max(0, Math.min(n - 1.001, ((x + half) / (2 * half)) * (n - 1)));
  const gz = Math.max(0, Math.min(n - 1.001, ((z + half) / (2 * half)) * (n - 1)));
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const u = gx - i;
  const v = gz - j;
  const a = (j * n + i) * 3;
  const b = a + n * 3;
  for (let c = 0; c < 3; c++) {
    out[c] = lerp(lerp(shaded.nodeRgb[a + c]!, shaded.nodeRgb[a + 3 + c]!, u), lerp(shaded.nodeRgb[b + c]!, shaded.nodeRgb[b + 3 + c]!, u), v);
  }
  return out;
}

/**
 * Colour the terrain for a given light: Lambertian hillshade, a soft cast
 * shadow, ambient occlusion in the gullies, cool sky light in the shade, and a
 * warm rim on sunlit snow as sunrise approaches (alpenglow). Light is worked
 * out at the grid nodes with smooth normals and averaged into each cell.
 *
 * When `around` is given (the wider landscape, already shaded), this terrain's
 * border takes its colours from it, so the two join without a seam.
 */
export function shadeTerrain(terrain: Terrain, sun: Sun, around?: { terrain: Terrain; shaded: ShadedTerrain }): ShadedTerrain {
  const steps = shadeTerrainSteps(terrain, sun, around);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

/** The same work as shadeTerrain, pausing every few rows so it can be spread over idle time on a slow device. */
export function* shadeTerrainSteps(terrain: Terrain, sun: Sun, around?: { terrain: Terrain; shaded: ShadedTerrain }): Generator<void, ShadedTerrain> {
  const { n, half } = terrain;
  const cells = n - 1;
  const step = (2 * half) / (n - 1);
  const surface = yield* surfaceSteps(terrain);
  const nodeRgb = new Float32Array(n * n * 3);
  const nodeDirect = new Float32Array(n * n);
  const outer: Rgb = [0, 0, 0];
  // Cast shadows are found per node, then softened once so their edges are not stepped.
  const hard = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) hard[j * n + i] = shadowAt(terrain, i, j, sun);
    if (j % ROWS_PER_STEP === ROWS_PER_STEP - 1) yield;
  }
  const shadow = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let total = 0;
      let weight = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          const jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
          const w = di === 0 && dj === 0 ? 2 : 1;
          total += hard[jj * n + ii]! * w;
          weight += w;
        }
      }
      shadow[j * n + i] = total / weight;
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const ny = surface.normal[k * 3 + 1]!;
      const lambert = Math.max(0, surface.normal[k * 3]! * sun.dir[0] + ny * sun.dir[1] + surface.normal[k * 3 + 2]! * sun.dir[2]);
      const light = lambert * shadow[k]!;
      // Sky light comes mostly from above, so walls get less of it than ledges.
      const fill = surface.occlusion[k]! * (0.72 + 0.28 * ny);
      const glow = sun.warmth * surface.snow[k]! * light * 0.55;
      nodeDirect[k] = light;
      const edge = around ? surface.edge[k]! : 0;
      if (edge > 0 && around) sampleShade(around.terrain, around.shaded, -half + i * step, -half + j * step, outer);
      for (let c = 0; c < 3; c++) {
        const lit = (surface.albedo[k * 3 + c]! / 255) * (sun.ambient[c]! * fill + sun.color[c]! * light) * (1 + glow * GLOW[c]!);
        const own = tone(lit * EXPOSURE);
        nodeRgb[k * 3 + c] = edge > 0 ? lerp(own, outer[c]!, edge) : own;
      }
    }
    if (j % (ROWS_PER_STEP * 4) === ROWS_PER_STEP * 4 - 1) yield;
  }
  const rgb = new Uint8ClampedArray(cells * cells * 3);
  const direct = new Float32Array(cells * cells);
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * n + i;
      const k = j * cells + i;
      direct[k] = (nodeDirect[a]! + nodeDirect[a + 1]! + nodeDirect[a + n]! + nodeDirect[a + n + 1]!) / 4;
      for (let c = 0; c < 3; c++) {
        rgb[k * 3 + c] = (nodeRgb[a * 3 + c]! + nodeRgb[(a + 1) * 3 + c]! + nodeRgb[(a + n) * 3 + c]! + nodeRgb[(a + n + 1) * 3 + c]!) / 4;
      }
    }
  }
  return { cells, rgb, height: surface.height, direct, nodeRgb, blueprint: surface.blueprint, inside: surface.inside };
}

/** Fade a colour towards the colour of the air: 0 = untouched, 1 = lost in the haze. */
export function hazeMix(color: Rgb, haze: Rgb, amount: number): Rgb {
  const t = clamp01(amount);
  return [lerp(color[0], haze[0], t), lerp(color[1], haze[1], t), lerp(color[2], haze[2], t)];
}

export const parseColor = toRgb;
export const mixColor = (a: string, b: string, t: number): Rgb => toRgb(interpolateRgb(a, b)(clamp01(t)));
