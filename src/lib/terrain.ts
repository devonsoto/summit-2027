/**
 * The mountain as a real surface: a seeded heightfield, plus everything that
 * lives on it (trail, descent line, camps, trees). Pure and deterministic.
 *
 * World space: x and z run from -1 to 1 across the ground, y is up. Heights
 * are stored 0–1 (1 = the summit) and multiplied by HEIGHT_SCALE when placed
 * in the world. The "front" face, where the trail runs, looks towards +z.
 */
import { contours } from 'd3-contour';
import { CAMPS } from './camps';
import { clamp01, lerp, makeNoise, seeded, smoothstep } from './random';

export interface Pt3 {
  x: number;
  y: number;
  z: number;
}

/** World height of the summit. */
export const HEIGHT_SCALE = 0.9;
/** Radius of the mountain's footprint. Inside it the mountain is "built"; outside is the landscape it stands in. */
export const RADIUS = 0.84;
/** Grid nodes per side at full detail (odd, so the summit is a node). */
export const GRID = 193;
/** Half-width of the landscape around the mountain (the mountain's own grid has a half-width of 1). */
export const OUTER_HALF = 3;
export const SNOW_LINE = 0.6;
export const TREE_LINE = 0.4;

const warpNoise = makeNoise(7);
const ridgeNoise = makeNoise(19);
const hillNoise = makeNoise(43);
const forestNoise = makeNoise(61);

/** Ridged multi-octave noise, 0–1: sharp crests, rounded hollows. */
function ridged(x: number, z: number, noise: (x: number, y: number) => number, octaves: number): number {
  let total = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let weight = 0;
  for (let o = 0; o < octaves; o++) {
    const n = 1 - Math.abs(2 * noise(x * frequency + o * 17.3, z * frequency - o * 9.1) - 1);
    total += n * n * amplitude;
    weight += amplitude;
    amplitude *= 0.5;
    frequency *= 2.05;
  }
  return total / weight;
}

/** The peak on its own, 0–1: a steep summit pyramid on five sharp ridges, with a lower shoulder. Zero outside its footprint. */
function peak(x: number, z: number, r: number): number {
  const s = r / RADIUS;
  if (s >= 1) return 0;
  const theta = Math.atan2(x, z);
  // Ridges (arêtes) radiate from the summit, bent by noise. The slope is concave everywhere, steepest near the
  // top, and falls away faster in the faces between ridges than along their crests.
  const warp = warpNoise(x * 1.9 + 11.5, z * 1.9 - 3.2) - 0.5;
  // The crest is very slightly rounded: a true knife-edge cannot be drawn cleanly on a grid.
  const across = Math.sin(theta * 2.5 + warp * 2.2 + 0.55);
  const crest = Math.max(0, 1 - Math.sqrt(across * across + 0.012)) ** 0.8;
  let h = (1 - s) ** lerp(2.9, 1.3, crest);
  const rough = ridged(x * 2.6 + 4.1, z * 2.6 + 8.7, ridgeNoise, 3);
  h *= 1 + 0.3 * (rough - 0.45) * smoothstep(0.03, 0.3, s);

  // A second, lower summit on the shoulder behind and to the right.
  const d = Math.hypot(x - 0.33, z + 0.29);
  const shoulder = 0.5 * Math.max(0, 1 - d / 0.27) ** 1.3 * (0.85 + 0.3 * rough);
  return h + shoulder * (1 - h);
}

/** The landscape the mountain stands in, 0–1: a valley floor at its foot rising into rolling foothills. */
function landscape(x: number, z: number, r: number): number {
  const ring = smoothstep(RADIUS * 0.95, RADIUS * 1.7, r);
  if (ring === 0) return 0;
  const far = smoothstep(0.9, 2.8, r);
  const rolling = 0.03 + 0.06 * hillNoise(x * 1.3 + 3, z * 1.3 - 7);
  // The foothills sink back to level ground before the haze line, so the far edge of the land is a clean horizon.
  const foothills = far * smoothstep(2.6, 1.9, r) * (0.05 + 0.24 * ridged(x * 0.55 - 2.2, z * 0.55 + 5.5, hillNoise, 2));
  return (rolling + foothills) * ring;
}

/** Height of the ground at any position, 0–1. The summit (0, 0) is exactly 1 and nothing is higher. */
export function heightFn(x: number, z: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
  const r = Math.hypot(x, z);
  return clamp01(peak(x, z, r) + landscape(x, z, r));
}

/** How wooded the ground is, 0–1: forest comes in patches, the same ones for the ground colour and the trees. */
export function forestDensity(x: number, z: number): number {
  return smoothstep(0.4, 0.68, forestNoise(x * 1.7 + 5.3, z * 1.7 - 1.7));
}

export interface Terrain {
  /** Nodes per side. */
  n: number;
  /** The grid covers -half … +half in x and z. */
  half: number;
  /** Heights 0–1, row-major: index = j * n + i. */
  heights: Float32Array;
}

const cache = new Map<string, Terrain>();

export function buildTerrain(n: number = GRID, half = 1): Terrain {
  const key = `${n}:${half}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const heights = new Float32Array(n * n);
  const step = (2 * half) / (n - 1);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) heights[j * n + i] = heightFn(-half + i * step, -half + j * step);
  }
  const terrain = { n, half, heights };
  cache.set(key, terrain);
  return terrain;
}

/** The same as buildTerrain, pausing every few rows so a big grid can be built in idle time. */
export function* buildTerrainSteps(n: number, half = 1): Generator<void, Terrain> {
  const key = `${n}:${half}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const heights = new Float32Array(n * n);
  const step = (2 * half) / (n - 1);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) heights[j * n + i] = heightFn(-half + i * step, -half + j * step);
    if (j % 6 === 5) yield;
  }
  const terrain = { n, half, heights };
  cache.set(key, terrain);
  return terrain;
}

/** Height 0–1 at any ground position, interpolated on the grid. */
export function sampleHeight(terrain: Terrain, x: number, z: number): number {
  const { n, heights } = terrain;
  const gx = ((x + terrain.half) / (2 * terrain.half)) * (n - 1);
  const gz = ((z + terrain.half) / (2 * terrain.half)) * (n - 1);
  // Beyond the grid the ground simply carries on.
  if (!(gx >= 0 && gz >= 0 && gx <= n - 1 && gz <= n - 1)) return heightFn(x, z);
  const i = Math.min(n - 2, Math.floor(gx));
  const j = Math.min(n - 2, Math.floor(gz));
  const fx = gx - i;
  const fz = gz - j;
  const a = heights[j * n + i]!;
  const b = heights[j * n + i + 1]!;
  const c = heights[(j + 1) * n + i]!;
  const d = heights[(j + 1) * n + i + 1]!;
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fz);
}

/** A point on the surface, in world space. */
export function onSurface(terrain: Terrain, x: number, z: number): Pt3 {
  return { x, y: sampleHeight(terrain, x, z) * HEIGHT_SCALE, z };
}

/** Unit normal of the surface at a grid node (world space, y up). */
export function normalAt(terrain: Terrain, i: number, j: number): [number, number, number] {
  const { n, heights } = terrain;
  const at = (ii: number, jj: number) => heights[Math.max(0, Math.min(n - 1, jj)) * n + Math.max(0, Math.min(n - 1, ii))]!;
  const step = (2 * terrain.half) / (n - 1);
  const dx = ((at(i + 1, j) - at(i - 1, j)) * HEIGHT_SCALE) / (2 * step);
  const dz = ((at(i, j + 1) - at(i, j - 1)) * HEIGHT_SCALE) / (2 * step);
  const length = Math.hypot(dx, 1, dz);
  return [-dx / length + 0, 1 / length, -dz / length + 0];
}

/**
 * Walking out from the summit along a compass bearing, the distance at which
 * the ground first drops to the given height. This is how points are placed
 * "at height h on the face that looks towards bearing θ".
 */
export function radiusAtHeight(terrain: Terrain, theta: number, height: number): number {
  const sin = Math.sin(theta);
  const cos = Math.cos(theta);
  const target = clamp01(height);
  const step = 0.004;
  let previous = 1;
  for (let r = step; r <= 1; r += step) {
    const h = sampleHeight(terrain, r * sin, r * cos);
    if (h <= target) {
      const span = previous - h;
      return span > 1e-9 ? r - step * ((target - h) / span) : r;
    }
    previous = h;
  }
  return 1;
}

function pointAt(terrain: Terrain, theta: number, height: number): Pt3 {
  const r = radiusAtHeight(terrain, theta, height);
  return { x: r * Math.sin(theta), y: clamp01(height) * HEIGHT_SCALE, z: r * Math.cos(theta) };
}

/** Lowest point of the trail and of every descent: where the slope begins to rise out of the valley. */
export const TRAILHEAD_HEIGHT = 0.05;
const TRAIL_SAMPLES = 520;
/** Bearing of the trail at a height fraction: switchbacks across the front face, tightening towards the top. */
function trailBearing(t: number): number {
  return 0.5 * (1 - 0.62 * t) * Math.sin(t * Math.PI * 2 * 3.25) * smoothstep(1, 0.93, t);
}

const heightForProgress = (progress: number): number => lerp(TRAILHEAD_HEIGHT, 1, clamp01(progress));

export interface Trail {
  points: Pt3[];
  /** Cumulative walking distance to each point. */
  lengths: number[];
  length: number;
}

const trailCache = new WeakMap<Terrain, Trail>();

/** The switchback trail from the trailhead (progress 0) to the summit (progress 1); height rises steadily along it. */
export function buildTrail(terrain: Terrain): Trail {
  const hit = trailCache.get(terrain);
  if (hit) return hit;
  const points: Pt3[] = [];
  const lengths: number[] = [];
  let total = 0;
  for (let k = 0; k <= TRAIL_SAMPLES; k++) {
    const t = k / TRAIL_SAMPLES;
    const p = pointAt(terrain, trailBearing(t), heightForProgress(t));
    if (k > 0) {
      const q = points[k - 1]!;
      total += Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
    }
    points.push(p);
    lengths.push(total);
  }
  const trail = { points, lengths, length: total };
  trailCache.set(terrain, trail);
  return trail;
}

/** Where the hiker stands for a progress of 0–1: on the trail, at that share of the summit's height. */
export function trailPoint(trail: Trail, progress: number): Pt3 {
  const f = clamp01(progress) * (trail.points.length - 1);
  const i = Math.min(trail.points.length - 2, Math.floor(f));
  const a = trail.points[i]!;
  const b = trail.points[i + 1]!;
  const k = f - i;
  return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k) };
}

/** Distance walked along the trail to reach a progress of 0–1. */
export function trailLengthAt(trail: Trail, progress: number): number {
  const f = clamp01(progress) * (trail.lengths.length - 1);
  const i = Math.min(trail.lengths.length - 2, Math.floor(f));
  return lerp(trail.lengths[i]!, trail.lengths[i + 1]!, f - i);
}

/** Progress (0–1) reached after walking a distance along the trail: path-length interpolation, for an even pace. */
export function progressAtLength(trail: Trail, distance: number): number {
  const s = Math.min(trail.length, Math.max(0, Number.isFinite(distance) ? distance : 0));
  let lo = 0;
  let hi = trail.lengths.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (trail.lengths[mid]! <= s) lo = mid;
    else hi = mid;
  }
  const span = trail.lengths[hi]! - trail.lengths[lo]!;
  const k = span > 0 ? (s - trail.lengths[lo]!) / span : 0;
  return (lo + k) / (trail.lengths.length - 1);
}

/**
 * A carved snowboard line from the hiker's spot to the valley floor: it weaves
 * either side of a fall line that drifts across the face, and every point is on the surface.
 */
export function descentLine(terrain: Terrain, progress: number): Pt3[] {
  const from = heightForProgress(progress);
  const start = trailBearing(clamp01(progress));
  const drop = from - TRAILHEAD_HEIGHT;
  const turns = Math.max(1, Math.round(drop * 7));
  const steps = Math.max(24, Math.round(drop * 220));
  const points: Pt3[] = [];
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const height = from - drop * t;
    // Turns are widest mid-run and close up at the start and the stop.
    const taper = Math.min(1, t * 5) * Math.min(1, (1 - t) * 5);
    const bearing = start + 0.3 * drop * t + 0.13 * taper * Math.sin(t * turns * Math.PI * 2);
    points.push(pointAt(terrain, bearing, height));
  }
  return points;
}

/** Positions along a line (0–1) where the rider changes direction, judged by the bearing from the summit. */
export function turnPositions(points: readonly Pt3[]): number[] {
  const turns: number[] = [];
  let previous = 0;
  let last = Math.atan2(points[0]?.x ?? 0, points[0]?.z ?? 1);
  for (let i = 1; i < points.length; i++) {
    const bearing = Math.atan2(points[i]!.x, points[i]!.z);
    const delta = bearing - last;
    last = bearing;
    if (Math.abs(delta) < 1e-5) continue;
    const direction = Math.sign(delta);
    if (previous !== 0 && direction !== previous) turns.push((i - 1) / (points.length - 1));
    previous = direction;
  }
  return turns;
}

/** Point at t (0–1) along a 3D line. */
export function pointAlong3(points: readonly Pt3[], t: number): Pt3 {
  const last = points.length - 1;
  if (last < 1) return points[0] ?? { x: 0, y: 0, z: 0 };
  const f = clamp01(t) * last;
  const i = Math.min(last - 1, Math.floor(f));
  const a = points[i]!;
  const b = points[i + 1]!;
  const k = f - i;
  return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k) };
}

export interface CampSite extends Pt3 {
  index: number;
  name: string;
  at: number;
}

/** Tents are pitched a little to the side of the trail so the hiker never stands on one. */
export function campSites(terrain: Terrain): CampSite[] {
  return CAMPS.slice(1, 4).map((camp) => {
    const bearing = trailBearing(camp.at);
    const side = bearing > 0 ? -1 : 1;
    // The same ground distance from the trail at every height (a fixed angle would close up near the top).
    const r = Math.max(0.08, radiusAtHeight(terrain, bearing, heightForProgress(camp.at)));
    const p = pointAt(terrain, bearing + side * Math.min(0.6, 0.058 / r), heightForProgress(camp.at));
    return { ...p, index: camp.index, name: camp.name, at: camp.at };
  });
}

export interface TreeSite extends Pt3 {
  /** Height 0–1, so the scene can tell whether the ground under the tree is built yet. */
  h: number;
  size: number;
}

const treeCache = new WeakMap<Terrain, TreeSite[]>();

/** Trees stand in the forest patches, thin out and shrink with height, avoid cliffs and the trail, and stop at the tree line. */
export function treeSites(terrain: Terrain): TreeSite[] {
  const hit = treeCache.get(terrain);
  if (hit) return hit;
  const random = seeded(606);
  const trail = buildTrail(terrain);
  const trees: TreeSite[] = [];
  for (let k = 0; k < 2600; k++) {
    const x = random() * 2 - 1;
    const z = random() * 2 - 1;
    const chance = random();
    const jitter = random();
    const h = sampleHeight(terrain, x, z);
    if (h > TREE_LINE) continue;
    const low = 1 - h / TREE_LINE; // 1 on the valley floor, 0 at the tree line
    if (chance > (0.05 + 0.5 * forestDensity(x, z)) * low ** 1.3) continue;
    const slope = Math.hypot(sampleHeight(terrain, x + 0.02, z) - h, sampleHeight(terrain, x, z + 0.02) - h) / 0.02;
    if (slope > 1.1) continue;
    const near = trailPoint(trail, (h - TRAILHEAD_HEIGHT) / (1 - TRAILHEAD_HEIGHT));
    if (Math.hypot(near.x - x, near.z - z) < 0.05) continue;
    trees.push({ x, y: h * HEIGHT_SCALE, z, h, size: 0.62 + 0.4 * low + 0.22 * jitter });
  }
  treeCache.set(terrain, trees);
  return trees;
}

export interface ContourLine {
  /** Height of the line, 0–1. */
  level: number;
  /** Closed or open rings of points on the surface at that height. */
  rings: Pt3[][];
}

/** Lines of equal height (d3-contour), placed on the surface in world space. */
export function contourLines(terrain: Terrain, levels: readonly number[]): ContourLine[] {
  const { n, heights } = terrain;
  const generator = contours().size([n, n]).smooth(true).thresholds([...levels]);
  return generator(Array.from(heights)).map((shape) => ({
    level: shape.value,
    rings: shape.coordinates.flatMap((polygon) =>
      polygon.map((ring) =>
        ring
          // d3-contour works in grid cells with a half-cell offset.
          .map(([gx, gz]) => ({
            x: -terrain.half + (2 * terrain.half * ((gx ?? 0) - 0.5)) / (n - 1),
            y: shape.value * HEIGHT_SCALE,
            z: -terrain.half + (2 * terrain.half * ((gz ?? 0) - 0.5)) / (n - 1),
          }))
          // Only the mountain is contoured, not the landscape around it.
          .filter((p) => Math.hypot(p.x, p.z) < RADIUS * 1.02),
      ),
    ),
  }));
}

/** Heights of the strata lines drawn on the built mountain. */
export const CONTOUR_LEVELS: readonly number[] = [0.08, 0.16, 0.24, 0.32, 0.4, 0.48, 0.56, 0.64, 0.72, 0.8, 0.88, 0.95];

/**
 * Height (0–1) of the build line for a progress of 0–1. It is level with the
 * hiker, except right at the start, where it sinks to the valley floor so that
 * nothing at all is built at 0%.
 */
export function buildHeight(progress: number): number {
  return heightForProgress(progress) * smoothstep(0, 0.03, clamp01(progress));
}

/** Height (0–1) at which the hiker stands for a progress of 0–1. */
export function hikerHeight(progress: number): number {
  return heightForProgress(progress);
}
