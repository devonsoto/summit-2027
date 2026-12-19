/**
 * Paints the mountain on a 2D canvas.
 *
 * The picture is made in two layers. The terrain layer (sky, distant ranges,
 * the landscape, the shaded mountain, and the things fixed to it) is painted
 * into an offscreen canvas and reused for as long as the camera and the build
 * height stay the same. The moving layer (hiker, rider, carved line, snow,
 * tents, "+N") is drawn on top every frame, hidden where the mountain is in
 * the way.
 *
 * While the camera or the build height is changing, the terrain is painted
 * straight away at whatever detail this device can hold a smooth frame at.
 * Once things are still, a full-detail picture is prepared in small slices of
 * idle time and cross-faded in. So a descent, where the camera holds still,
 * is shown at full detail, and a slow phone is never blocked by one long task.
 */
import { CAMPS } from '../../lib/camps';
import { PERSPECTIVE, gridOrder, makeCamera, project } from '../../lib/project3d';
import type { Camera, ViewAngle } from '../../lib/project3d';
import { clamp01, lerp, seeded, smoothstep } from '../../lib/random';
import { hazeMix, parseColor, shadeTerrain, shadeTerrainSteps, sunFor } from '../../lib/shading';
import type { Rgb, ShadedTerrain, Sun } from '../../lib/shading';
import { skyFor } from '../../lib/sky';
import {
  CONTOUR_LEVELS, GRID, HEIGHT_SCALE, OUTER_HALF, RADIUS, buildHeight, buildTerrain, buildTerrainSteps, buildTrail,
  campSites, contourLines, pointAlong3, sampleHeight, trailPoint, treeSites,
} from '../../lib/terrain';
import type { CampSite, Pt3, Terrain, Trail, TreeSite } from '../../lib/terrain';

export type RidePhase = 'ready' | 'ride' | 'stop';

export interface RideFrame {
  line: Pt3[];
  /** Position along the line of each turn apex, 0–1. */
  turns: number[];
  phase: RidePhase;
  /** Progress through the current phase, 0–1. */
  k: number;
  /** Position along the line, 0–1. */
  u: number;
  /** Length of the ride phase in ms (used to age the snow thrown at each turn). */
  duration: number;
  stopMs: number;
}

/** 0 = full detail, 1 = half, 2 = quarter. */
export type Detail = 0 | 1 | 2;

export interface SceneFrame {
  /** Time of this frame (performance.now), for the cross-fade. */
  now: number;
  width: number;
  height: number;
  dpr: number;
  view: ViewAngle;
  zoom: number;
  /** How much of the mountain is built, 0–1. Also sets the time of day. */
  built: number;
  /** Where the hiker is on the trail, as progress 0–1. */
  hiker: number;
  /** Distance walked, used to swing the legs; null when standing still. */
  stride: number | null;
  ride: RideFrame | null;
  /** "+N" labels rising from the hiker: text and age 0–1. */
  floats: { text: string; age: number }[];
  /** Seconds since each camp's tent was pitched (slot 0–2); negative when not reached. */
  tentAge: number[];
  /** True while the camera or the build height is changing from frame to frame. */
  moving: boolean;
}

export interface SceneReport {
  /** Detail of the terrain picture now on screen. */
  detail: Detail;
  /** Time spent painting this frame, in ms. */
  ms: number;
  /** True when the terrain had to be repainted this frame (false when the stored picture was reused). */
  repainted: boolean;
  /** Of `ms`, the time spent repainting the terrain (0 when it was reused). */
  terrainMs: number;
  /** True while a cross-fade is running: keep painting. */
  fading: boolean;
  /** True while a better picture is being prepared in the background. */
  working: boolean;
  /** False when the hiker (or rider) is behind the mountain from this angle. */
  figureVisible: boolean;
}

const NODES: readonly number[] = [GRID, (GRID - 1) / 2 + 1, (GRID - 1) / 4 + 1];
const peakTerrain = (detail: Detail): Terrain => buildTerrain(NODES[detail]!);
/* (Grids are built in slices by relight() before they are ever asked for here, so these calls only look them up.) */
const landTerrain = (detail: Detail): Terrain => buildTerrain(NODES[detail]!, OUTER_HALF);

/**
 * The trail, camps, trees and contours are all placed on the half-detail
 * surface. It is built in the background straight after the page loads, so
 * nothing here runs while the page itself is starting up.
 */
const BUCKETS = (NODES[1]! - 1) / 2;
interface Base {
  terrain: Terrain;
  trail: Trail;
  camps: CampSite[];
}
let base: Base | null = null;

/** True once the mountain is ready to be drawn (a moment after load). */
export function sceneReady(): boolean {
  return base !== null;
}
/** The surface things stand on, and the trail up it. Only available once sceneReady() is true. */
export function sceneBase(): Base {
  if (!base) throw new Error('The scene is not ready yet');
  return base;
}

type Fixed =
  | { kind: 'tree'; tree: TreeSite; inside: boolean }
  | { kind: 'dot'; p: Pt3; t: number }
  | { kind: 'contour'; a: Pt3; b: Pt3; level: number }
  | { kind: 'flag' }
  | { kind: 'sign'; p: Pt3 };

const bucketOf = (x: number, z: number): number => {
  const i = Math.max(0, Math.min(BUCKETS - 1, Math.floor(((x + 1) / 2) * BUCKETS)));
  const j = Math.max(0, Math.min(BUCKETS - 1, Math.floor(((z + 1) / 2) * BUCKETS)));
  return j * BUCKETS + i;
};

/** Things fixed to the mountain, sorted into the bucket they stand in. */
const FIXED: Fixed[][] = Array.from({ length: BUCKETS * BUCKETS }, () => []);
/** Goes up when more fixed things arrive, so stored pictures made without them are repainted. */
let fixedVersion = 1;

/** Everything needed for a first picture: the surface, the trail on it, and the light at quarter detail. */
function* boot(built: number): Generator<void, void> {
  const terrain = yield* buildTerrainSteps(NODES[1]!);
  const trail = buildTrail(terrain);
  yield;
  trail.points.forEach((p, k) => {
    if (k % 2 === 0) FIXED[bucketOf(p.x, p.z)]!.push({ kind: 'dot', p, t: k / (trail.points.length - 1) });
  });
  FIXED[bucketOf(0, 0)]!.push({ kind: 'flag' });
  const head = trail.points[0]!;
  const sign = { x: head.x - 0.09, y: sampleHeight(terrain, head.x - 0.09, head.z) * HEIGHT_SCALE, z: head.z };
  FIXED[bucketOf(sign.x, sign.z)]!.push({ kind: 'sign', p: sign });
  yield;
  yield* relight(2, lightKey(built));
  base = { terrain, trail, camps: campSites(terrain) };
  listener?.();
}

/** Contour rings and trees take longer to work out, so they are added in idle time after the first frame. */
function* addScenery(): Generator<void, void> {
  const { terrain } = sceneBase();
  for (const line of contourLines(terrain, CONTOUR_LEVELS)) {
    for (const ring of line.rings) {
      for (let k = 1; k < ring.length; k++) {
        const a = ring[k - 1]!;
        const b = ring[k]!;
        if (Math.hypot(b.x - a.x, b.z - a.z) > 0.08) continue; // a gap where the ring left the mountain
        FIXED[bucketOf((a.x + b.x) / 2, (a.z + b.z) / 2)]!.push({ kind: 'contour', a, b, level: line.level });
      }
    }
    yield;
  }
  for (const tree of treeSites(terrain)) FIXED[bucketOf(tree.x, tree.z)]!.push({ kind: 'tree', tree, inside: Math.hypot(tree.x, tree.z) < RADIUS });
  fixedVersion += 1;
}

/** Fixed directions for thrown snow, so every run looks the same. */
const SPRAY: { vx: number; vy: number; r: number }[] = (() => {
  const random = seeded(909);
  return Array.from({ length: 12 }, () => ({ vx: 22 + random() * 46, vy: -(26 + random() * 52), r: 1.4 + random() * 1.9 }));
})();

const STARS: { bearing: number; altitude: number; r: number; o: number }[] = (() => {
  const random = seeded(2027);
  return Array.from({ length: 170 }, () => ({ bearing: random() * Math.PI * 2, altitude: random(), r: 0.5 + random() * 1.1, o: 0.35 + random() * 0.6 }));
})();

/** Three distant ranges as functions of compass bearing, so they wrap all the way round. */
const RANGES: { waves: { k: number; phase: number; w: number }[]; rise: number; depth: number; color: Rgb }[] = (() => {
  const random = seeded(71);
  const make = (ks: number[], rise: number, depth: number, color: string) => ({
    waves: ks.map((k, i) => ({ k, phase: random() * 6.283, w: 1 / (i + 1.4) })),
    rise,
    depth,
    color: parseColor(color),
  });
  return [make([2, 5, 9, 17], 0.3, 0, '#3a4a7a'), make([3, 7, 13, 24, 41], 0.2, 0.5, '#2a3b68'), make([4, 9, 19, 33, 57], 0.15, 1, '#1e2d55')];
})();

const FIELD_OF_VIEW = 1.5;
/** How far back the landscape runs before it is lost in the haze, in world units. */
const HORIZON = 2.55;
/** How far each corner of a cell is pushed out from its centre, in pixels, so no seam shows between neighbours. */
const GROW = 1.1;
const FADE_MS = 240;
/** Longest a slice of background work may run before giving the page back. */
const SLICE_MS = 6;
/** A frame painted while things move should take no longer than this. */
const FRAME_BUDGET_MS = 15;
const NAVY = '#0b1730';
const ORANGE = '#f0803c';
const CREAM = '#f6f4ee';
const css = (c: Rgb): string => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
const wrapPi = (a: number): number => {
  let d = a % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
const easeOutCubic = (k: number): number => 1 - (1 - k) ** 3;
const easeOutBack = (k: number): number => 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2;

// ── Light: worked out per level of detail, and only again when the time of day has moved on ──
interface Lit {
  key: number;
  sun: Sun;
  land: ShadedTerrain;
  peak: ShadedTerrain;
}
const lit: (Lit | undefined)[] = [undefined, undefined, undefined];
const lightKey = (built: number): number => Math.round(clamp01(built) * 200);

/** Quarter detail is cheap enough to light on the spot; it is what the very first frame is made of. */
function quarterLight(key: number): Lit {
  const hit = lit[2];
  if (hit && hit.key === key) return hit;
  const sun = sunFor(key / 200);
  const land = shadeTerrain(landTerrain(2), sun);
  const entry = { key, sun, land, peak: shadeTerrain(peakTerrain(2), sun, { terrain: landTerrain(2), shaded: land }) };
  lit[2] = entry;
  return entry;
}

function* relight(detail: Detail, key: number): Generator<void, Lit> {
  const hit = lit[detail];
  if (hit && hit.key === key) return hit;
  const peak = yield* buildTerrainSteps(NODES[detail]!);
  const land = yield* buildTerrainSteps(NODES[detail]!, OUTER_HALF);
  const sun = sunFor(key / 200);
  const landShade = yield* shadeTerrainSteps(land, sun);
  const entry = { key, sun, land: landShade, peak: yield* shadeTerrainSteps(peak, sun, { terrain: land, shaded: landShade }) };
  lit[detail] = entry;
  return entry;
}

const ringCache = { key: -1, segments: [] as { a: Pt3; b: Pt3 }[] };
function buildRing(built: number): { a: Pt3; b: Pt3 }[] {
  const key = Math.round(clamp01(built) * 2000);
  if (ringCache.key === key) return ringCache.segments;
  const segments: { a: Pt3; b: Pt3 }[] = [];
  if (key > 0 && key < 2000) {
    for (const line of contourLines(sceneBase().terrain, [buildHeight(key / 2000)])) {
      for (const ring of line.rings) {
        for (let k = 1; k < ring.length; k++) {
          const a = ring[k - 1]!;
          const b = ring[k]!;
          if (Math.hypot(b.x - a.x, b.z - a.z) <= 0.08) segments.push({ a, b });
        }
      }
    }
  }
  ringCache.key = key;
  ringCache.segments = segments;
  return segments;
}

/** Project every node of a grid in one pass, without allocating per node. */
function projectGrid(terrain: Terrain, camera: Camera, px: Float32Array, py: Float32Array): void {
  const { n, half, heights } = terrain;
  const step = (2 * half) / (n - 1);
  const { cosYaw, sinYaw, cosPitch, sinPitch, scale, cx, cy } = camera;
  for (let j = 0; j < n; j++) {
    const z = -half + j * step;
    for (let i = 0; i < n; i++) {
      const x = -half + i * step;
      const y = heights[j * n + i]! * HEIGHT_SCALE;
      const xr = x * cosYaw - z * sinYaw;
      const zr = x * sinYaw + z * cosYaw;
      const k = scale / (1 - (zr * cosPitch + y * sinPitch) * PERSPECTIVE);
      px[j * n + i] = cx + k * xr;
      py[j * n + i] = cy - k * (y * cosPitch - zr * sinPitch);
    }
  }
}

/**
 * True when nothing stands between a point and the camera. The mountain is a
 * heightfield, so it is enough to walk from the point towards the camera and
 * see whether the ground ever rises above the line of sight.
 */
export function inView(camera: Camera, x: number, y: number, z: number): boolean {
  const dx = camera.sinYaw * camera.cosPitch;
  const dy = camera.sinPitch;
  const dz = camera.cosYaw * camera.cosPitch;
  const ground = sceneBase().terrain;
  for (let t = 0.02; t < 1.7; t += 0.02) {
    const qy = y + dy * t;
    if (qy > HEIGHT_SCALE) return true;
    const qx = x + dx * t;
    const qz = z + dz * t;
    if (qx * qx + qz * qz > 1.4) return true;
    if (sampleHeight(ground, qx, qz) * HEIGHT_SCALE > qy + 0.004) return false;
  }
  return true;
}

// ── Figures: canvas paths, drawn twice (a light rim first, then the ink) so they read against rock, blueprint and night snow ──
type Stroke = (path: () => void, width: number, color: string) => void;

function withRim(ctx: CanvasRenderingContext2D, draw: (stroke: Stroke, fill: (path: () => void, color: string) => void) => void): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const rim of [true, false]) {
    draw(
      (path, width, color) => {
        ctx.beginPath();
        path();
        ctx.lineWidth = rim ? width + 3 : width;
        ctx.strokeStyle = rim ? CREAM : color;
        ctx.stroke();
      },
      (path, color) => {
        ctx.beginPath();
        path();
        if (rim) {
          ctx.lineWidth = 3;
          ctx.strokeStyle = CREAM;
          ctx.stroke();
        } else {
          ctx.fillStyle = color;
          ctx.fill();
        }
      },
    );
  }
}

function drawHiker(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, facing: 1 | -1, stride: number | null): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size * facing, size);
  ctx.fillStyle = 'rgba(11,23,48,0.28)';
  ctx.beginPath();
  ctx.ellipse(0, 1, 10, 2.4, 0, 0, Math.PI * 2);
  ctx.fill();
  const swing = stride === null ? 0.3 : Math.sin(stride * 55) * 0.46;
  const bob = stride === null ? 0 : -Math.abs(Math.cos(stride * 55)) * 1.3;
  withRim(ctx, (stroke, fill) => {
    for (const direction of [1, -1]) {
      stroke(() => {
        ctx.moveTo(0, -13);
        ctx.lineTo(Math.sin(swing * direction) * 13.6, -13 + Math.cos(swing * direction) * 13.6);
      }, 3.2, NAVY);
    }
    fill(() => ctx.roundRect(-7.5, -25 + bob, 6, 10, 2), ORANGE);
    stroke(() => {
      ctx.moveTo(0, -13 + bob);
      ctx.lineTo(1, -24 + bob);
    }, 5.2, NAVY);
    fill(() => ctx.arc(1.5, -29.5 + bob, 4, 0, Math.PI * 2), NAVY);
    stroke(() => {
      ctx.moveTo(3, -20 + bob);
      ctx.lineTo(9, 0);
    }, 1.3, NAVY);
  });
  ctx.restore();
}

function drawRider(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, flip: 1 | -1, tilt: number, squash: number, lean: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size * flip, size);
  ctx.rotate(tilt);
  withRim(ctx, (stroke, fill) => {
    stroke(() => {
      ctx.moveTo(-13, 0);
      ctx.lineTo(13, 0);
    }, 3.6, ORANGE);
    ctx.save();
    ctx.rotate(lean);
    ctx.scale(2 - squash, squash); // squash and stretch, roughly keeping volume
    stroke(() => {
      ctx.moveTo(-5, -1);
      ctx.lineTo(-2, -9);
      ctx.lineTo(4, -9);
      ctx.lineTo(7, -1);
    }, 3.4, NAVY);
    stroke(() => {
      ctx.moveTo(1, -9);
      ctx.lineTo(-1, -19);
    }, 5, NAVY);
    stroke(() => {
      ctx.moveTo(-9, -13);
      ctx.lineTo(-1, -17);
      ctx.lineTo(8, -15);
    }, 2.4, NAVY);
    fill(() => ctx.arc(-1.5, -24, 4, 0, Math.PI * 2), NAVY);
    ctx.restore();
  });
  ctx.restore();
}

/** A small layered conifer with a soft shadow on the snow. */
function drawTree(ctx: CanvasRenderingContext2D, x: number, y: number, tall: number, dark: string, light: string, sunLeft: boolean, shadow: string): void {
  const side = sunLeft ? 1 : -1; // the shadow falls away from the light
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(x + side * tall * 0.34, y + tall * 0.02, tall * 0.44, tall * 0.1, side * -0.12, 0, Math.PI * 2);
  ctx.fill();
  for (let tier = 0; tier < 3; tier++) {
    const base = y - tall * (0.1 + 0.25 * tier);
    const top = tier === 2 ? y - tall : base - tall * 0.44;
    const wide = tall * (0.3 - 0.065 * tier);
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x - wide, base);
    ctx.lineTo(x + wide, base);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x - side * wide, base);
    ctx.lineTo(x - side * wide * 0.15, base);
    ctx.closePath();
    ctx.fill();
  }
}

// ── The terrain layer ───────────────────────────────────────────────────────
interface Shot {
  width: number;
  height: number;
  dpr: number;
  yaw: number;
  pitch: number;
  built: number;
  /** Camera zoom. Stored pictures are always made at 1 and scaled when shown. */
  zoom: number;
}
const shotKey = (s: Shot): string =>
  `${s.width}x${s.height}@${s.dpr}|${s.yaw.toFixed(4)}|${s.pitch.toFixed(4)}|${Math.round(clamp01(s.built) * 2000)}`;

const buffers = new Map<number, { px: Float32Array; py: Float32Array }>();
function bufferFor(n: number, slot: number): { px: Float32Array; py: Float32Array } {
  const key = n * 4 + slot;
  let hit = buffers.get(key);
  if (!hit) {
    hit = { px: new Float32Array(n * n), py: new Float32Array(n * n) };
    buffers.set(key, hit);
  }
  return hit;
}

/**
 * Paint the terrain layer for one camera position. It pauses after every few
 * rows of cells, so it can either be run straight through or spread over idle time.
 */
function* paintTerrain(ctx: CanvasRenderingContext2D, shot: Shot, detail: Detail, light: Lit, slot: number): Generator<void, void> {
  const { width, height, dpr, built } = shot;
  const camera = makeCamera({ yaw: shot.yaw, pitch: shot.pitch }, width, height, shot.zoom);
  const sky = skyFor(built);
  const { sun, land, peak } = light;
  const haze = parseColor(sky.haze);
  const unit = camera.scale / shot.zoom / 400;
  const { cosYaw, sinYaw } = camera;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);

  // Sky
  const far = project(camera, -HORIZON * sinYaw, 0, -HORIZON * cosYaw); // the ground straight ahead, at the haze line
  const horizonY = Math.max(height * 0.14, Math.min(height * 0.9, far.sy));
  const gradient = ctx.createLinearGradient(0, 0, 0, horizonY);
  for (const stop of sky.stops) gradient.addColorStop(stop.offset, stop.color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  const forward = camera.yaw + Math.PI; // compass bearing the camera looks along
  const screenX = (bearing: number): number => camera.cx - (wrapPi(bearing - forward) * width) / FIELD_OF_VIEW;

  if (sky.starOpacity > 0) {
    ctx.fillStyle = CREAM;
    for (const star of STARS) {
      const sx = screenX(star.bearing);
      if (sx < -4 || sx > width + 4) continue;
      ctx.globalAlpha = star.o * sky.starOpacity;
      ctx.beginPath();
      ctx.arc(sx, star.altitude * horizonY * 0.8, star.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // The moon or sun, where the light actually comes from.
  const sunX = screenX(Math.atan2(sun.dir[0], sun.dir[2]));
  if (sunX > -260 && sunX < width + 260) {
    const sunY = horizonY - sun.dir[1] * horizonY * lerp(0.7, 0.3, sun.warmth);
    const radius = lerp(70, 230, sun.warmth) * Math.max(0.6, unit);
    const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, radius);
    const core = sun.warmth > 0.5 ? '255,236,196' : '214,226,255';
    glow.addColorStop(0, `rgba(${core},${lerp(0.5, 0.95, sun.warmth)})`);
    glow.addColorStop(0.18, `rgba(${core},${lerp(0.16, 0.5, sun.warmth)})`);
    glow.addColorStop(1, `rgba(${core},0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(sunX - radius, sunY - radius, radius * 2, radius * 2);
    ctx.fillStyle = sun.warmth > 0.5 ? '#fff3d6' : '#e9eeff';
    ctx.beginPath();
    ctx.arc(sunX, sunY, lerp(9, 19, sun.warmth) * Math.max(0.6, unit), 0, Math.PI * 2);
    ctx.fill();
  }

  // Distant ranges: a panorama that turns with the camera. The nearest one is the colour the landscape fades into.
  let farColor: Rgb = haze;
  for (const range of RANGES) {
    const hazed = hazeMix(range.color, haze, 0.62 - 0.4 * range.depth);
    // The ranges catch a little of the light too, so they belong to the same morning.
    farColor = [0, 1, 2].map((c) => hazed[c]! * (0.82 + 0.3 * sun.warmth * (1 - range.depth * 0.5))) as Rgb;
    ctx.fillStyle = css(farColor);
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let sx = 0; sx <= width + 6; sx += 6) {
      const bearing = forward - ((sx - camera.cx) * FIELD_OF_VIEW) / width;
      let f = 0;
      for (const wave of range.waves) f += Math.sin(bearing * wave.k + wave.phase) * wave.w;
      ctx.lineTo(sx, horizonY + 6 - range.rise * height * (0.5 + 0.3 * f));
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();
  }
  yield;

  const level = buildHeight(built);
  const ring = new Map<number, { a: Pt3; b: Pt3 }[]>();
  for (const segment of buildRing(built)) {
    const bucket = bucketOf(segment.a.x, segment.a.z);
    const list = ring.get(bucket);
    if (list) list.push(segment);
    else ring.set(bucket, [segment]);
  }

  // Which way the light falls on screen, for the lit side of each tree and the lie of its shadow.
  const sunLeft = sun.dir[0] * cosYaw - sun.dir[2] * sinYaw < 0;
  const treeDark = css(hazeMix([13, 28, 36], [20, 40, 40], sun.warmth));
  const treeLight = css(hazeMix([44, 70, 92], [104, 122, 84], sun.warmth));
  const treeShadow = `rgba(16,26,62,${lerp(0.2, 0.3, sun.warmth).toFixed(2)})`;
  const ringGlow = `rgba(240,128,60,${lerp(0.34, 0.26, sun.warmth).toFixed(2)})`;
  const figure = Math.max(0.8, unit * 1.35);

  const drawFixed = (item: Fixed): void => {
    switch (item.kind) {
      case 'contour': {
        const a = project(camera, item.a.x, item.a.y, item.a.z);
        const b = project(camera, item.b.x, item.b.y, item.b.z);
        // Strata on what is built; the rings of the plan on what is not.
        ctx.strokeStyle = item.level <= level ? 'rgba(11,23,48,0.13)' : 'rgba(206,224,255,0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
        return;
      }
      case 'dot': {
        const p = project(camera, item.p.x, item.p.y, item.p.z);
        const isBuilt = item.t <= built + 1e-6;
        ctx.fillStyle = isBuilt ? 'rgba(255,255,255,0.96)' : 'rgba(214,228,255,0.5)';
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, (isBuilt ? 1.7 : 1.1) * Math.max(0.7, unit) * p.k, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      case 'tree': {
        const { tree } = item;
        if (item.inside && tree.h > level) return; // a tree appears once the ground under it is built
        const p = project(camera, tree.x, tree.y, tree.z);
        if (p.sx < -30 || p.sx > width + 30 || p.sy < -10 || p.sy > height + 60) return;
        drawTree(ctx, p.sx, p.sy, tree.size * 21 * unit * p.k, treeDark, treeLight, sunLeft, treeShadow);
        return;
      }
      case 'flag': {
        // Planted just beside the very top, so the hiker can stand on the summit without hiding it.
        const top = project(camera, 0, HEIGHT_SCALE, 0);
        const size = unit * top.k;
        const p = { sx: top.sx + 13 * size, sy: top.sy + 5 * size };
        ctx.save();
        ctx.globalAlpha = built >= 0.999 ? 1 : 0.8;
        ctx.strokeStyle = CREAM;
        ctx.lineWidth = 2 * size;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.sx, p.sy);
        ctx.lineTo(p.sx, p.sy - 34 * size);
        ctx.stroke();
        ctx.fillStyle = ORANGE;
        ctx.beginPath();
        ctx.moveTo(p.sx, p.sy - 34 * size);
        ctx.lineTo(p.sx + 26 * size, p.sy - 26.5 * size);
        ctx.lineTo(p.sx, p.sy - 19 * size);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        return;
      }
      case 'sign': {
        const p = project(camera, item.p.x, item.p.y, item.p.z);
        const size = figure * p.k;
        ctx.strokeStyle = NAVY;
        ctx.lineWidth = 2 * size;
        ctx.beginPath();
        ctx.moveTo(p.sx, p.sy);
        ctx.lineTo(p.sx, p.sy - 19 * size);
        ctx.stroke();
        ctx.fillStyle = ORANGE;
        ctx.beginPath();
        ctx.moveTo(p.sx - 8 * size, p.sy - 19 * size);
        ctx.lineTo(p.sx + 11 * size, p.sy - 19 * size);
        ctx.lineTo(p.sx + 15 * size, p.sy - 15 * size);
        ctx.lineTo(p.sx + 11 * size, p.sy - 11 * size);
        ctx.lineTo(p.sx - 8 * size, p.sy - 11 * size);
        ctx.closePath();
        ctx.fill();
        return;
      }
    }
  };

  const drawRing = (segments: { a: Pt3; b: Pt3 }[]): void => {
    // The build line: a thin bright line with a soft glow, following the contour at the height reached.
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const segment of segments) {
      const a = project(camera, segment.a.x, segment.a.y, segment.a.z);
      const b = project(camera, segment.b.x, segment.b.y, segment.b.z);
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
    }
    ctx.strokeStyle = ringGlow;
    ctx.lineWidth = Math.max(4, 6 * unit);
    ctx.stroke();
    ctx.strokeStyle = '#ffc089';
    ctx.lineWidth = Math.max(1.1, 1.5 * unit);
    ctx.stroke();
  };

  const order = gridOrder(camera.yaw);
  const hazeR = haze[0];
  const hazeG = haze[1];
  const hazeB = haze[2];
  // Level ground always faces the camera, so the winding of a level square tells us which sign is "towards us".
  const flatA = project(camera, 0, 0, 0);
  const flatB = project(camera, 1, 0, 0);
  const flatD = project(camera, 0, 0, 1);
  const front = Math.sign((flatB.sx - flatA.sx) * (flatD.sy - flatA.sy) - (flatD.sx - flatA.sx) * (flatB.sy - flatA.sy)) || 1;
  const outerAscending = order.outer === 'i' ? order.iAscending : order.jAscending;

  // The landscape around the mountain: far side first, the part in front of the mountain afterwards.
  const landGrid = landTerrain(detail);
  const ln = landGrid.n;
  const lcells = ln - 1;
  const lstep = (2 * OUTER_HALF) / lcells;
  const landXY = bufferFor(ln, slot * 2);
  projectGrid(landGrid, camera, landXY.px, landXY.py);
  const lx = landXY.px;
  const ly = landXY.py;
  const blockLo = (lcells * (OUTER_HALF - 1)) / (2 * OUTER_HALF);
  const blockHi = (lcells * (OUTER_HALF + 1)) / (2 * OUTER_HALF);
  const landRow = (outer: number, inFront: boolean): void => {
    const o = outerAscending ? outer : lcells - 1 - outer;
    // "In front" means nearer the camera than the whole of the mountain's own grid.
    const isFront = outerAscending ? o >= blockHi : o < blockLo;
    if (isFront !== inFront) return;
    for (let inner = 0; inner < lcells; inner++) {
      const ii = order.outer === 'i' ? outer : inner;
      const jj = order.outer === 'i' ? inner : outer;
      const i = order.iAscending ? ii : lcells - 1 - ii;
      const j = order.jAscending ? jj : lcells - 1 - jj;
      if (i >= blockLo && i < blockHi && j >= blockLo && j < blockHi) continue; // the mountain's own grid covers this
      const x = -OUTER_HALF + (i + 0.5) * lstep;
      const z = -OUTER_HALF + (j + 0.5) * lstep;
      const r = Math.hypot(x, z);
      if (r > HORIZON + 0.3) continue;
      const a = j * ln + i;
      const ax = lx[a]!;
      const ay = ly[a]!;
      const bx = lx[a + 1]!;
      const by = ly[a + 1]!;
      const cx = lx[a + ln + 1]!;
      const cy = ly[a + ln + 1]!;
      const dx = lx[a + ln]!;
      const dy = ly[a + ln]!;
      if (Math.min(ax, bx, cx, dx) > width || Math.max(ax, bx, cx, dx) < 0 || Math.min(ay, by, cy, dy) > height) continue;
      // Hidden only if both halves of the cell face away.
      if (((bx - ax) * (dy - ay) - (dx - ax) * (by - ay)) * front <= 0 && ((dx - cx) * (by - cy) - (bx - cx) * (dy - cy)) * front <= 0) continue;
      const mx = (ax + bx + cx + dx) * 0.25;
      const my = (ay + by + cy + dy) * 0.25;
      const ga = GROW / (Math.abs(ax - mx) + Math.abs(ay - my) + 0.5);
      const gb = GROW / (Math.abs(bx - mx) + Math.abs(by - my) + 0.5);
      const gc = GROW / (Math.abs(cx - mx) + Math.abs(cy - my) + 0.5);
      const gd = GROW / (Math.abs(dx - mx) + Math.abs(dy - my) + 0.5);
      ctx.beginPath();
      ctx.moveTo(ax + (ax - mx) * ga, ay + (ay - my) * ga);
      ctx.lineTo(bx + (bx - mx) * gb, by + (by - my) * gb);
      ctx.lineTo(cx + (cx - mx) * gc, cy + (cy - my) * gc);
      ctx.lineTo(dx + (dx - mx) * gd, dy + (dy - my) * gd);
      ctx.closePath();
      const k = (j * lcells + i) * 3;
      // Air between here and there: a little with distance from the camera, then all of it towards the haze line.
      const towards = x * sinYaw + z * cosYaw;
      const air = clamp01((-towards - 0.3) * 0.1);
      const lost = smoothstep(1.5, HORIZON, r);
      const red = lerp(lerp(land.rgb[k]!, hazeR, air), farColor[0], lost);
      const green = lerp(lerp(land.rgb[k + 1]!, hazeG, air), farColor[1], lost);
      const blue = lerp(lerp(land.rgb[k + 2]!, hazeB, air), farColor[2], lost);
      ctx.fillStyle = `rgb(${red | 0},${green | 0},${blue | 0})`;
      ctx.fill();
    }
  };
  const pauseEvery = detail === 0 ? 3 : 8;
  for (let outer = 0; outer < lcells; outer++) {
    landRow(outer, false);
    if (outer % pauseEvery === pauseEvery - 1) yield;
  }

  // The mountain, far to near.
  const terrain = peakTerrain(detail);
  const n = terrain.n;
  const cells = n - 1;
  const step = 2 / cells;
  const heights = terrain.heights;
  const peakXY = bufferFor(n, slot * 2 + 1);
  projectGrid(terrain, camera, peakXY.px, peakXY.py);
  const px = peakXY.px;
  const py = peakXY.py;
  const perBucket = cells / BUCKETS; // 4 at full detail, 2 at half, 1 at quarter
  for (let outer = 0; outer < cells; outer++) {
    for (let inner = 0; inner < cells; inner++) {
      const ii = order.outer === 'i' ? outer : inner;
      const jj = order.outer === 'i' ? inner : outer;
      const i = order.iAscending ? ii : cells - 1 - ii;
      const j = order.jAscending ? jj : cells - 1 - jj;
      const a = j * n + i;
      const k = j * cells + i;
      const ax = px[a]!;
      const ay = py[a]!;
      const bx = px[a + 1]!;
      const by = py[a + 1]!;
      const cx = px[a + n + 1]!;
      const cy = py[a + n + 1]!;
      const dx = px[a + n]!;
      const dy = py[a + n]!;
      // A cell that faces away from the camera is always hidden by the nearer ground rising in front of it.
      if (
        (((bx - ax) * (dy - ay) - (dx - ax) * (by - ay)) * front > 0 || ((dx - cx) * (by - cy) - (bx - cx) * (dy - cy)) * front > 0) &&
        !(Math.min(ax, bx, cx, dx) > width || Math.max(ax, bx, cx, dx) < 0 || Math.min(ay, by, cy, dy) > height)
      ) {
        const mx = (ax + bx + cx + dx) * 0.25;
        const my = (ay + by + cy + dy) * 0.25;
        const ga = GROW / (Math.abs(ax - mx) + Math.abs(ay - my) + 0.5);
        const gb = GROW / (Math.abs(bx - mx) + Math.abs(by - my) + 0.5);
        const gc = GROW / (Math.abs(cx - mx) + Math.abs(cy - my) + 0.5);
        const gd = GROW / (Math.abs(dx - mx) + Math.abs(dy - my) + 0.5);
        ctx.beginPath();
        ctx.moveTo(ax + (ax - mx) * ga, ay + (ay - my) * ga);
        ctx.lineTo(bx + (bx - mx) * gb, by + (by - my) * gb);
        ctx.lineTo(cx + (cx - mx) * gc, cy + (cy - my) * gc);
        ctx.lineTo(dx + (dx - mx) * gd, dy + (dy - my) * gd);
        ctx.closePath();
        const h0 = heights[a]!;
        const h1 = heights[a + 1]!;
        const h2 = heights[a + n + 1]!;
        const h3 = heights[a + n]!;
        const low = Math.min(h0, h1, h2, h3);
        const high = Math.max(h0, h1, h2, h3);
        if (peak.inside[k] === 1 && low >= level) {
          // Not built yet: the same relief, drawn as a blueprint.
          ctx.fillStyle = `rgb(${peak.blueprint[k * 3]},${peak.blueprint[k * 3 + 1]},${peak.blueprint[k * 3 + 2]})`;
        } else if (peak.inside[k] === 1 && high > level) {
          // The build line crosses this cell: built below it, blueprint above, split where the line falls.
          const lowX = h0 === low ? ax : h1 === low ? bx : h2 === low ? cx : dx;
          const lowY = h0 === low ? ay : h1 === low ? by : h2 === low ? cy : dy;
          const highX = h0 === high ? ax : h1 === high ? bx : h2 === high ? cx : dx;
          const highY = h0 === high ? ay : h1 === high ? by : h2 === high ? cy : dy;
          const split = ctx.createLinearGradient(lowX, lowY, highX, highY);
          const t = Math.min(0.999, Math.max(0.001, (level - low) / (high - low)));
          const builtColor = `rgb(${peak.rgb[k * 3]},${peak.rgb[k * 3 + 1]},${peak.rgb[k * 3 + 2]})`;
          const planColor = `rgb(${peak.blueprint[k * 3]},${peak.blueprint[k * 3 + 1]},${peak.blueprint[k * 3 + 2]})`;
          split.addColorStop(0, builtColor);
          split.addColorStop(t, builtColor);
          split.addColorStop(t, planColor);
          split.addColorStop(1, planColor);
          ctx.fillStyle = split;
        } else {
          const towards = (-1 + (i + 0.5) * step) * sinYaw + (-1 + (j + 0.5) * step) * cosYaw;
          const air = towards < -0.3 ? Math.min(1, (-towards - 0.3) * 0.1) : 0;
          const red = peak.rgb[k * 3]!;
          const green = peak.rgb[k * 3 + 1]!;
          const blue = peak.rgb[k * 3 + 2]!;
          ctx.fillStyle = `rgb(${(red + (hazeR - red) * air) | 0},${(green + (hazeG - green) * air) | 0},${(blue + (hazeB - blue) * air) | 0})`;
        }
        ctx.fill();
      }
      // Everything fixed here is drawn after the nearest of the cells that share its bucket.
      const lastI = order.iAscending ? i % perBucket === perBucket - 1 : i % perBucket === 0;
      const lastJ = order.jAscending ? j % perBucket === perBucket - 1 : j % perBucket === 0;
      if (lastI && lastJ) {
        const bucket = Math.floor(j / perBucket) * BUCKETS + Math.floor(i / perBucket);
        const fixed = FIXED[bucket]!;
        for (let q = 0; q < fixed.length; q++) drawFixed(fixed[q]!);
        const segments = ring.get(bucket);
        if (segments) drawRing(segments);
      }
    }
    if (outer % pauseEvery === pauseEvery - 1) yield;
  }

  for (let outer = 0; outer < lcells; outer++) {
    landRow(outer, true);
    if (outer % pauseEvery === pauseEvery - 1) yield;
  }
}

// ── Stored pictures, and the background work that improves them ─────────────
interface Picture {
  canvas: HTMLCanvasElement;
  key: string;
  detail: Detail;
  light: number;
  fixed: number;
}

let front: Picture | null = null;
let back: Picture | null = null;
let fadeFrom = -1e9;
let listener: (() => void) | null = null;
/** Typical cost of painting the terrain straight through, per level of detail (0 = not yet measured). */
const paintMs: [number, number, number] = [0, 0, 0];

/** Called whenever background work has produced something new to show. */
export function onSceneUpdate(callback: (() => void) | null): void {
  listener = callback;
}

function pictureFor(existing: Picture | null, shot: Shot): Picture {
  const canvas = existing?.canvas ?? document.createElement('canvas');
  const w = Math.max(1, Math.round(shot.width * shot.dpr));
  const h = Math.max(1, Math.round(shot.height * shot.dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { canvas, key: '', detail: 2, light: -1, fixed: 0 };
}

interface Job {
  id: number;
  steps: Generator<void, void>;
}
let job: Job | null = null;
let jobKey = '';
let jobSerial = 0;
let pumping = false;

function pump(): void {
  pumping = false;
  const current = job;
  if (!current) return;
  const started = performance.now();
  // Always take at least one step, then keep going until the slice is used up.
  do {
    if (current.steps.next().done) {
      if (job === current) job = null;
      break;
    }
  } while (performance.now() - started < SLICE_MS && job === current);
  if (job) schedule();
}

/** A message channel gives a fresh task with no delay; nested timers are held back by several milliseconds each. */
const channel = typeof MessageChannel === 'undefined' ? null : new MessageChannel();
if (channel) channel.port1.onmessage = pump;

function schedule(): void {
  if (pumping) return;
  pumping = true;
  if (channel) channel.port2.postMessage(0);
  else setTimeout(pump, 0);
}

let sceneryQueued = false;
let work: Picture | null = null;

/** Prepare a better picture of the same shot in the background: more detail, and the light brought up to date. */
function improve(shot: Shot, key: string): void {
  const wanted = `${key}|${lightKey(shot.built)}`;
  if (job && jobKey === wanted) return;
  jobKey = wanted;
  const id = ++jobSerial;
  const steps = (function* (): Generator<void, void> {
    if (!sceneryQueued) {
      sceneryQueued = true;
      yield* addScenery();
    }
    // Half detail first if the screen is still showing the quarter-detail first frame, then full.
    const targets: Detail[] = !front || front.key !== key || front.detail === 2 ? [1, 0] : [0];
    for (const detail of targets) {
      const light = yield* relight(detail, lightKey(shot.built));
      work = pictureFor(work, shot);
      const ctx = work.canvas.getContext('2d');
      if (!ctx) return;
      yield* paintTerrain(ctx, shot, detail, light, 1);
      if (id !== jobSerial) return;
      // Swap the finished picture in and cross-fade to it.
      const done: Picture = { canvas: work.canvas, key, detail, light: light.key, fixed: fixedVersion };
      work = back;
      back = front;
      front = done;
      fadeFrom = performance.now();
      listener?.();
      yield;
    }
    // Keep the half-detail light current too, for the next time the mountain is turned.
    yield* relight(1, lightKey(shot.built));
  })();
  job = { id, steps };
  schedule();
}

/** Start working out the half-detail light ahead of the first drag (no effect once it exists). */
export function warmScene(built: number): void {
  if (!base || lit[1] || job) return;
  const id = ++jobSerial;
  jobKey = 'warm';
  job = {
    id,
    steps: (function* (): Generator<void, void> {
      yield* relight(1, lightKey(built));
    })(),
  };
  schedule();
}

/** The most detail whose light is ready and which this device can paint within a frame. */
function movingDetail(): Detail {
  // Costs that have not been measured are estimated from the level below, so a slow device never has to
  // find out the hard way with one very long frame.
  const half = paintMs[1] || paintMs[2] * 2.3 || Infinity;
  const full = paintMs[0] || half * 4.3;
  if (lit[0] && full <= FRAME_BUDGET_MS) return 0;
  if (lit[1] && half <= FRAME_BUDGET_MS) return 1;
  return 2;
}

/** Paints one frame. */
export function drawScene(ctx: CanvasRenderingContext2D, frame: SceneFrame): SceneReport {
  const started = performance.now();
  const { width, height, dpr, built } = frame;
  const shot: Shot = { width, height, dpr, yaw: frame.view.yaw, pitch: frame.view.pitch, built, zoom: 1 };
  const key = shotKey(shot);
  let repainted = false;
  let terrainMs = 0;
  let shown: Detail = front?.detail ?? 2;

  if (!base) {
    // Nothing is ready yet: show the sky, and get the mountain ready in the background.
    const sky = skyFor(built);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const gradient = ctx.createLinearGradient(0, 0, 0, height * 0.72);
    for (const stop of sky.stops) gradient.addColorStop(stop.offset, stop.color);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    if (!job) {
      jobKey = 'boot';
      job = { id: ++jobSerial, steps: boot(built) };
      schedule();
    }
    return { detail: 2, ms: performance.now() - started, repainted: false, terrainMs: 0, fading: false, working: true, figureVisible: true };
  }
  const { trail: TRAIL, camps: CAMP_SITES } = base;

  const stored = front !== null && front.key === key;
  if (!stored && job && jobKey !== 'warm' && !jobKey.startsWith(`${key}|`)) {
    // Background work on a shot that is no longer wanted.
    job = null;
    jobKey = '';
    jobSerial += 1;
  }

  /** Paint the terrain in one go, at a detail this device can keep up with. */
  const paintNow = (target: CanvasRenderingContext2D, zoom: number): Lit => {
    const detail = movingDetail();
    const light = detail === 2 ? quarterLight(lightKey(built)) : lit[detail]!;
    const before = performance.now();
    const steps = paintTerrain(target, { ...shot, zoom }, detail, light, 0);
    while (!steps.next().done);
    terrainMs = performance.now() - before;
    paintMs[detail] = paintMs[detail] === 0 ? terrainMs : paintMs[detail]! * 0.8 + terrainMs * 0.2;
    // While painting at quarter detail, let the estimate for half drift towards what quarter suggests.
    if (detail === 2 && paintMs[1] > 0) paintMs[1] = paintMs[1] * 0.85 + terrainMs * 2.3 * 0.15;
    shown = detail;
    repainted = true;
    return light;
  };

  const camera = makeCamera(frame.view, width, height, frame.zoom);
  let fade = 1;
  if (!stored && frame.moving) {
    // The shot is changing every frame: paint straight onto the screen. Storing a picture that will be thrown
    // away on the next frame would cost more than painting it.
    paintNow(ctx, frame.zoom);
  } else {
    if (!stored) {
      // The shot has just come to rest. Paint it once into a stored picture, so the frames that follow (a ride,
      // a tent going up) only have to copy it, and the full-detail version gets the time it needs.
      const picture = pictureFor(front, shot);
      const target = picture.canvas.getContext('2d');
      const light = target ? paintNow(target, 1) : quarterLight(lightKey(built));
      front = { canvas: picture.canvas, key, detail: shown, light: light.key, fixed: fixedVersion };
      fadeFrom = -1e9;
    }
    const picture = front!;
    fade = back && back.key === key ? clamp01((frame.now - fadeFrom) / FADE_MS) : 1;
    // Stored pictures are made at a zoom of 1 and scaled about the summit when the camera has moved in for a ride.
    const z = frame.zoom;
    const rest = camera.scale / z;
    const restY = camera.cy - (z - 1) * rest * HEIGHT_SCALE;
    ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * camera.cx * (1 - z), dpr * (restY * (1 - z) + (z - 1) * rest * HEIGHT_SCALE));
    ctx.globalAlpha = 1;
    if (fade < 1 && back) {
      // Cross-fade from the picture that was showing.
      ctx.drawImage(back.canvas, 0, 0, width, height);
      ctx.globalAlpha = fade * fade * (3 - 2 * fade);
    }
    ctx.drawImage(picture.canvas, 0, 0, width, height);
    shown = picture.detail;
    const stale = picture.detail !== 0 || picture.light !== lightKey(built) || picture.fixed !== fixedVersion;
    if (stale && !frame.moving) improve(shot, key);
  }
  ctx.globalAlpha = 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.setLineDash([]);

  // ── The moving layer ──
  const unit = camera.scale / 400;
  const figure = Math.max(0.8, unit * 1.35);
  const person = Math.max(0.8, unit * 1.55); // the hiker and rider are never less than about 27px tall

  // Tents: an outline until the camp is reached, then pitched.
  CAMP_SITES.forEach((site: CampSite, slot) => {
    if (!inView(camera, site.x, site.y + 0.012, site.z)) return;
    const p = project(camera, site.x, site.y, site.z);
    const size = figure * p.k;
    const age = frame.tentAge[slot] ?? -1;
    ctx.save();
    ctx.translate(p.sx, p.sy);
    if (age < 0) {
      ctx.scale(size, size);
      ctx.strokeStyle = 'rgba(224,234,255,0.8)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(-11, 0);
      ctx.lineTo(0, -15);
      ctx.lineTo(11, 0);
      ctx.closePath();
      ctx.stroke();
    } else {
      // The tent rises from the ground where it stands.
      const rise = age >= 0.42 ? 1 : 0.2 + 0.8 * easeOutBack(age / 0.42);
      ctx.globalAlpha = Math.min(1, age / 0.2);
      ctx.scale(size, size * rise);
      ctx.fillStyle = ORANGE;
      ctx.strokeStyle = CREAM;
      ctx.lineWidth = 1.2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-11, 0);
      ctx.lineTo(0, -15);
      ctx.lineTo(11, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = NAVY;
      ctx.beginPath();
      ctx.moveTo(-3.5, 0);
      ctx.lineTo(0, -8);
      ctx.lineTo(3.5, 0);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, -15);
      ctx.lineTo(0, -23);
      ctx.stroke();
      ctx.fillStyle = CREAM;
      ctx.beginPath();
      ctx.moveTo(0, -23);
      ctx.lineTo(8, -20.5);
      ctx.lineTo(0, -18);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  });

  const hikerPoint = trailPoint(TRAIL, frame.hiker);
  let figurePoint = hikerPoint;
  let figureVisible = true;

  if (frame.ride) {
    const { line, turns, phase, k, u, duration, stopMs } = frame.ride;
    const at = pointAlong3(line, u);
    figurePoint = at;
    // Heading and lean are measured over a stretch of the line either side of the rider, so they change smoothly.
    const heading = (from: number, to: number): number => {
      const a = pointAlong3(line, clamp01(from));
      const b = pointAlong3(line, clamp01(to));
      const pa = project(camera, a.x, a.y, a.z);
      const pb = project(camera, b.x, b.y, b.z);
      return Math.atan2(pb.sy - pa.sy, pb.sx - pa.sx);
    };
    const angle = u < 0.985 ? heading(u - 0.02, u + 0.03) : 0.15;
    const turning = u < 0.95 ? wrapPi(heading(u, u + 0.06) - heading(u - 0.06, u)) : 0;
    const headingLeft = Math.abs(angle) > Math.PI / 2;
    const raw = headingLeft ? (angle > 0 ? angle - Math.PI : angle + Math.PI) : angle;
    const flip: 1 | -1 = headingLeft ? -1 : 1;
    let tilt = Math.max(-0.75, Math.min(0.75, raw)) * flip;
    let squash = 1;
    // Lean into the turn: the tighter the turn, the further over.
    let lean = Math.max(-0.42, Math.min(0.42, turning * 0.55)) * flip + 0.06;
    if (phase === 'ready') {
      squash = 1 - 0.24 * easeOutCubic(k); // anticipation: crouch
      lean = -0.1 * easeOutCubic(k);
      tilt *= easeOutCubic(k);
    } else if (phase === 'ride') {
      squash = 0.8 + 0.12 * Math.min(1, k * 6);
      lean *= Math.min(1, k * 5);
    } else {
      tilt *= 1 - easeOutCubic(k); // the board swings flat across the slope
      squash = 0.8 + 0.2 * easeOutBack(k); // follow-through: settle with a little overshoot
      lean = -0.17 * (1 - easeOutCubic(k));
    }

    // The carved line: a groove in the snow, a cool shadow under a bright line. Hidden stretches are left out.
    const last = line.length - 1;
    const upTo = Math.floor(u * last);
    const trace = (): void => {
      ctx.beginPath();
      let pen = false;
      for (let s = 0; s <= upTo + 1; s++) {
        const p3 = s <= upTo ? line[s]! : at;
        if (!inView(camera, p3.x, p3.y + 0.006, p3.z)) {
          pen = false;
          continue;
        }
        const p = project(camera, p3.x, p3.y, p3.z);
        if (pen) ctx.lineTo(p.sx, p.sy);
        else ctx.moveTo(p.sx, p.sy);
        pen = true;
      }
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    trace();
    ctx.strokeStyle = 'rgba(60,84,150,0.45)';
    ctx.lineWidth = 5.2 * unit;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.96)';
    ctx.lineWidth = 3 * unit;
    ctx.stroke();

    const puff = (p3: Pt3, dx: number, dy: number, r: number, o: number): void => {
      if (o <= 0 || !inView(camera, p3.x, p3.y + 0.01, p3.z)) return;
      const p = project(camera, p3.x, p3.y, p3.z);
      ctx.fillStyle = `rgba(255,255,255,${o.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(p.sx + dx * unit * 1.3, p.sy + dy * unit * 1.3, Math.max(0.6, r * unit * 1.3), 0, Math.PI * 2);
      ctx.fill();
    };
    const elapsed = phase === 'ready' ? 0 : phase === 'ride' ? u * duration : duration + k * stopMs;
    turns.forEach((turnU, turnIndex) => {
      const age = elapsed - turnU * duration;
      if (age <= 0 || age > 620) return;
      const origin = pointAlong3(line, turnU);
      const side = turnIndex % 2 === 0 ? 1 : -1;
      const t = age / 1000;
      for (let q = 0; q < 6; q++) {
        const s = SPRAY[(turnIndex * 5 + q) % SPRAY.length]!;
        puff(origin, side * s.vx * t, s.vy * t + 150 * t * t, s.r * (1 - age / 780), 0.95 * (1 - age / 620));
      }
    });
    if (phase === 'ride' && u > 0.01) {
      for (let q = 1; q <= 5; q++) puff(pointAlong3(line, u - q * 0.012), -flip * q * 1.5, -2 - q * 1.6, 2.8 - q * 0.4, 0.8 - q * 0.13);
    }
    if (phase === 'stop') {
      const t = (k * stopMs) / 1000;
      for (const s of SPRAY) puff(at, flip * (8 + s.vx * 1.25 * t), -2 + s.vy * 1.1 * t + 170 * t * t, s.r * 1.15 * (1 - k * 0.8), 0.95 * (1 - k));
    }

    figureVisible = inView(camera, at.x, at.y + 0.03, at.z);
    if (figureVisible) {
      const p = project(camera, at.x, at.y, at.z);
      drawRider(ctx, p.sx, p.sy, person * p.k, flip, tilt, squash, lean);
    }
  } else {
    figureVisible = inView(camera, hikerPoint.x, hikerPoint.y + 0.03, hikerPoint.z);
    if (figureVisible) {
      const p = project(camera, hikerPoint.x, hikerPoint.y, hikerPoint.z);
      const next = trailPoint(TRAIL, Math.min(1, frame.hiker + 0.01));
      const q = project(camera, next.x, next.y, next.z);
      drawHiker(ctx, p.sx, p.sy, person * p.k, q.sx >= p.sx ? 1 : -1, frame.stride);
    }
  }

  // Behind the mountain from here: a quiet marker shows where, so there is always something to find.
  if (!figureVisible) {
    const p = project(camera, figurePoint.x, figurePoint.y, figurePoint.z);
    const x = Math.max(60, Math.min(width - 60, p.sx));
    const y = Math.max(26, Math.min(height - 30, p.sy - 14 * person));
    ctx.save();
    ctx.strokeStyle = 'rgba(246,244,238,0.9)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = "600 12px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(11,23,48,0.9)';
    const label = frame.ride ? 'Rider on the far side' : 'Hiker on the far side';
    ctx.strokeText(label, x, y + 13);
    ctx.fillStyle = CREAM;
    ctx.fillText(label, x, y + 13);
    ctx.restore();
  }

  // "+N" for a small win, rising from the hiker.
  if (frame.floats.length > 0) {
    const p = project(camera, hikerPoint.x, hikerPoint.y, hikerPoint.z);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 ${Math.round(22 * Math.max(0.9, unit))}px 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif`;
    ctx.lineJoin = 'round';
    for (const label of frame.floats) {
      const t = clamp01(label.age);
      const rise = t < 0.18 ? lerp(8, 0, t / 0.18) : lerp(0, -30, (t - 0.18) / 0.82);
      ctx.globalAlpha = t < 0.18 ? t / 0.18 : 1 - (t - 0.18) / 0.82;
      ctx.lineWidth = 4;
      ctx.strokeStyle = NAVY;
      ctx.strokeText(label.text, p.sx, p.sy - 44 * person + rise);
      ctx.fillStyle = '#ffb37a';
      ctx.fillText(label.text, p.sx, p.sy - 44 * person + rise);
    }
    ctx.globalAlpha = 1;
  }

  return { detail: shown, ms: performance.now() - started, repainted, terrainMs, fading: fade < 1, working: job !== null, figureVisible };
}

/** Progress thresholds of the three tented camps, in slot order. */
export const TENT_THRESHOLDS: readonly number[] = CAMPS.slice(1, 4).map((camp) => camp.at);
