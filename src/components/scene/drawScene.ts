/**
 * Paints the mountain on a 2D canvas: sky, distant ranges, the landscape the
 * mountain stands in, the shaded mountain itself (painter's algorithm over
 * grid cells), and everything standing on it. Things on the mountain are drawn
 * straight after the cell they stand in, so nearer terrain painted later hides
 * them exactly when it should.
 */
import { CAMPS } from '../../lib/camps';
import { PERSPECTIVE, gridOrder, makeCamera, project } from '../../lib/project3d';
import type { Camera, ViewAngle } from '../../lib/project3d';
import { clamp01, lerp, seeded, smoothstep } from '../../lib/random';
import { hazeMix, parseColor, shadeTerrain, sunFor } from '../../lib/shading';
import type { Rgb, ShadedTerrain, Sun } from '../../lib/shading';
import { skyFor } from '../../lib/sky';
import {
  CONTOUR_LEVELS, GRID, HEIGHT_SCALE, OUTER_HALF, RADIUS, buildHeight, buildTerrain, buildTrail, campSites,
  contourLines, pointAlong3, trailPoint, treeSites,
} from '../../lib/terrain';
import type { CampSite, Pt3, Terrain, TreeSite } from '../../lib/terrain';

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

/** 0 = full detail (at rest), 1 = half (while something moves), 2 = quarter (while moving on a slow device). */
export type Detail = 0 | 1 | 2;

export interface SceneFrame {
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
  detail: Detail;
}

/** The mountain's own grid at three levels of detail, and the landscape around it at two. */
const PEAK: readonly Terrain[] = [buildTerrain(GRID), buildTerrain((GRID - 1) / 2 + 1), buildTerrain((GRID - 1) / 4 + 1)];
const LAND: readonly Terrain[] = [buildTerrain(193, OUTER_HALF), buildTerrain(97, OUTER_HALF), buildTerrain(49, OUTER_HALF)];
const FINE = PEAK[0]!;
/** Things on the mountain are sorted into a fixed grid of buckets, whatever detail the surface is drawn at. */
const BUCKETS = (GRID - 1) / 2;
const TRAIL = buildTrail(FINE);
const CAMP_SITES = campSites(FINE);
const TREES = treeSites(FINE);

type Item =
  | { kind: 'tree'; tree: TreeSite; inside: boolean }
  | { kind: 'dot'; p: Pt3; t: number }
  | { kind: 'contour'; a: Pt3; b: Pt3; level: number }
  | { kind: 'ring'; a: Pt3; b: Pt3 }
  | { kind: 'camp'; site: CampSite; slot: number }
  | { kind: 'flag' }
  | { kind: 'sign'; p: Pt3 }
  | { kind: 'carve'; a: Pt3; b: Pt3 }
  | { kind: 'snow'; p: Pt3; dx: number; dy: number; r: number; o: number }
  | { kind: 'hiker' }
  | { kind: 'rider' };

const bucketOf = (x: number, z: number): number => {
  const i = Math.max(0, Math.min(BUCKETS - 1, Math.floor(((x + 1) / 2) * BUCKETS)));
  const j = Math.max(0, Math.min(BUCKETS - 1, Math.floor(((z + 1) / 2) * BUCKETS)));
  return j * BUCKETS + i;
};

/** Things that never move, sorted once into the bucket they stand in. */
const STATIC: Item[][] = (() => {
  const buckets: Item[][] = Array.from({ length: BUCKETS * BUCKETS }, () => []);
  const put = (x: number, z: number, item: Item) => buckets[bucketOf(x, z)]!.push(item);
  for (const line of contourLines(FINE, CONTOUR_LEVELS)) {
    for (const ring of line.rings) {
      // Every second point is plenty for a smooth line.
      for (let k = 2; k < ring.length; k += 2) {
        const a = ring[k - 2]!;
        const b = ring[k]!;
        if (Math.hypot(b.x - a.x, b.z - a.z) > 0.08) continue; // a gap where the ring left the mountain
        put((a.x + b.x) / 2, (a.z + b.z) / 2, { kind: 'contour', a, b, level: line.level });
      }
    }
  }
  TRAIL.points.forEach((p, k) => {
    if (k % 2 === 0) put(p.x, p.z, { kind: 'dot', p, t: k / (TRAIL.points.length - 1) });
  });
  for (const tree of TREES) put(tree.x, tree.z, { kind: 'tree', tree, inside: Math.hypot(tree.x, tree.z) < RADIUS });
  CAMP_SITES.forEach((site, slot) => put(site.x, site.z, { kind: 'camp', site, slot }));
  put(0, 0, { kind: 'flag' });
  const head = TRAIL.points[0]!;
  put(head.x - 0.09, head.z, { kind: 'sign', p: { x: head.x - 0.09, y: head.y, z: head.z } });
  return buckets;
})();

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
const css = (c: Rgb): string => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
const wrapPi = (a: number): number => {
  let d = a % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

// ── Shading cache: recomputed only when the light changes ───────────────────
interface Lit {
  key: number;
  sun: Sun;
  land: ShadedTerrain;
  peak: ShadedTerrain;
}
const litCache: (Lit | undefined)[] = [];
let rebuilt = false;
function litFor(detail: Detail, built: number): Lit {
  const key = Math.round(clamp01(built) * 200);
  const hit = litCache[detail];
  if (hit && hit.key === key) return hit;
  rebuilt = true;
  const sun = sunFor(key / 200);
  const land = shadeTerrain(LAND[detail]!, sun);
  const entry = { key, sun, land, peak: shadeTerrain(PEAK[detail]!, sun, { terrain: LAND[detail]!, shaded: land }) };
  litCache[detail] = entry;
  return entry;
}

/** Work out the light for the moving-detail surface now, so the first moving frame does not have to. */
export function warmScene(built: number): void {
  litFor(1, built);
}

const ringCache = { key: -1, segments: [] as { a: Pt3; b: Pt3 }[] };
function buildRing(built: number): { a: Pt3; b: Pt3 }[] {
  const key = Math.round(clamp01(built) * 2000);
  if (ringCache.key === key) return ringCache.segments;
  const segments: { a: Pt3; b: Pt3 }[] = [];
  if (key > 0 && key < 2000) {
    for (const line of contourLines(PEAK[1]!, [buildHeight(key / 2000)])) {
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

// ── Figures (drawn with canvas paths so they stay crisp at any pixel ratio) ──
const NAVY = '#0b1730';
const ORANGE = '#f0803c';
const CREAM = '#f6f4ee';

function halo(ctx: CanvasRenderingContext2D, draw: () => void): void {
  ctx.save();
  ctx.shadowColor = 'rgba(246,244,238,0.95)';
  ctx.shadowBlur = 3;
  draw();
  ctx.restore();
}

function drawHiker(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, facing: 1 | -1, stride: number | null): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size * facing, size);
  ctx.fillStyle = 'rgba(11,23,48,0.25)';
  ctx.beginPath();
  ctx.ellipse(0, 1, 9, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();
  halo(ctx, () => {
    const swing = stride === null ? 0.3 : Math.sin(stride * 55) * 0.46;
    const bob = stride === null ? 0 : -Math.abs(Math.cos(stride * 55)) * 1.3;
    ctx.lineCap = 'round';
    ctx.strokeStyle = NAVY;
    ctx.lineWidth = 3.2;
    for (const direction of [1, -1]) {
      ctx.beginPath();
      ctx.moveTo(0, -13);
      ctx.lineTo(Math.sin(swing * direction) * 13.6, -13 + Math.cos(swing * direction) * 13.6);
      ctx.stroke();
    }
    ctx.translate(0, bob);
    ctx.fillStyle = ORANGE;
    ctx.beginPath();
    ctx.roundRect(-7.5, -25, 6, 10, 2);
    ctx.fill();
    ctx.lineWidth = 5.2;
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(1, -24);
    ctx.stroke();
    ctx.fillStyle = NAVY;
    ctx.beginPath();
    ctx.arc(1.5, -29.5, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(3, -20);
    ctx.lineTo(9, 0);
    ctx.stroke();
  });
  ctx.restore();
}

function drawRider(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, flip: 1 | -1, tilt: number, squash: number, lean: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size * flip, size);
  ctx.rotate(tilt);
  halo(ctx, () => {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = ORANGE;
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(-13, 0);
    ctx.lineTo(13, 0);
    ctx.stroke();
    ctx.rotate(lean);
    ctx.scale(2 - squash, squash); // squash and stretch, roughly keeping volume
    ctx.strokeStyle = NAVY;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(-5, -1);
    ctx.lineTo(-2, -9);
    ctx.lineTo(4, -9);
    ctx.lineTo(7, -1);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(1, -9);
    ctx.lineTo(-1, -19);
    ctx.stroke();
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-9, -13);
    ctx.lineTo(-1, -17);
    ctx.lineTo(8, -15);
    ctx.stroke();
    ctx.fillStyle = NAVY;
    ctx.beginPath();
    ctx.arc(-1.5, -24, 4, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

const easeOutCubic = (k: number): number => 1 - (1 - k) ** 3;
const easeOutBack = (k: number): number => 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2;

/** A small layered conifer with a soft shadow on the snow. */
function drawTree(ctx: CanvasRenderingContext2D, x: number, y: number, tall: number, dark: string, lit: string, sunLeft: boolean, shadow: string): void {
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
    ctx.fillStyle = lit;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x - side * wide, base);
    ctx.lineTo(x - side * wide * 0.15, base);
    ctx.closePath();
    ctx.fill();
  }
}

/** Paints one frame. Returns true when the light had to be recomputed (such a frame is not a fair timing sample). */
export function drawScene(ctx: CanvasRenderingContext2D, frame: SceneFrame): boolean {
  rebuilt = false;
  const { width, height, dpr, built, detail } = frame;
  const camera = makeCamera(frame.view, width, height, frame.zoom);
  const sky = skyFor(built);
  const { sun, land, peak } = litFor(detail, built);
  const haze = parseColor(sky.haze);
  const unit = camera.scale / 400; // figure size relative to the reference layout
  const { cosYaw, sinYaw } = camera;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);

  // ── Sky ──
  const far = project(camera, HORIZON * sinYaw * -1, 0, HORIZON * cosYaw * -1); // the ground straight ahead, at the haze line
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

  // ── Distant ranges: a panorama that turns with the camera. The nearest one is the colour the landscape fades into. ──
  let farColor: Rgb = haze;
  for (const range of RANGES) {
    farColor = hazeMix(range.color, haze, 0.62 - 0.4 * range.depth);
    // The ranges catch a little of the light too, so they belong to the same morning.
    farColor = [0, 1, 2].map((c) => farColor[c]! * (0.82 + 0.3 * sun.warmth * (1 - range.depth * 0.5))) as Rgb;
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

  // ── Things that move this frame, sorted into their buckets ──
  const level = buildHeight(built);
  const moving = new Map<number, Item[]>();
  const put = (p: Pt3, item: Item) => {
    const cell = bucketOf(p.x, p.z);
    const list = moving.get(cell);
    if (list) list.push(item);
    else moving.set(cell, [item]);
  };
  for (const segment of buildRing(built)) put(segment.a, { kind: 'ring', a: segment.a, b: segment.b });

  const hikerPoint = trailPoint(TRAIL, frame.hiker);
  let riderPoint: Pt3 | null = null;
  let riderPose = { flip: 1 as 1 | -1, tilt: 0, squash: 1, lean: 0 };
  if (frame.ride) {
    const { line, turns, phase, k, u, duration, stopMs } = frame.ride;
    const at = pointAlong3(line, u);
    riderPoint = at;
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
    riderPose = { flip, tilt, squash, lean };

    const last = line.length - 1;
    const upTo = Math.floor(u * last);
    for (let s = 1; s <= upTo; s++) put(line[s]!, { kind: 'carve', a: line[s - 1]!, b: line[s]! });
    if (upTo < last) put(at, { kind: 'carve', a: line[upTo]!, b: at });

    const elapsed = phase === 'ready' ? 0 : phase === 'ride' ? u * duration : duration + k * stopMs;
    turns.forEach((turnU, turnIndex) => {
      const age = elapsed - turnU * duration;
      if (age <= 0 || age > 620) return;
      const origin = pointAlong3(line, turnU);
      const side = turnIndex % 2 === 0 ? 1 : -1;
      const t = age / 1000;
      for (let q = 0; q < 6; q++) {
        const s = SPRAY[(turnIndex * 5 + q) % SPRAY.length]!;
        put(origin, { kind: 'snow', p: origin, dx: side * s.vx * t, dy: s.vy * t + 150 * t * t, r: s.r * (1 - age / 780), o: 0.95 * (1 - age / 620) });
      }
    });
    if (phase === 'ride' && u > 0.01) {
      for (let q = 1; q <= 5; q++) {
        const behind = pointAlong3(line, u - q * 0.012);
        put(behind, { kind: 'snow', p: behind, dx: -flip * q * 1.5, dy: -2 - q * 1.6, r: 2.8 - q * 0.4, o: 0.8 - q * 0.13 });
      }
    }
    if (phase === 'stop') {
      const t = (k * stopMs) / 1000;
      for (const s of SPRAY) {
        put(at, { kind: 'snow', p: at, dx: flip * (8 + s.vx * 1.25 * t), dy: -2 + s.vy * 1.1 * t + 170 * t * t, r: s.r * 1.15 * (1 - k * 0.8), o: 0.95 * (1 - k) });
      }
    }
    put(at, { kind: 'rider' });
  } else {
    put(hikerPoint, { kind: 'hiker' });
  }

  // Which way the light falls on screen, for the lit side of each tree and the lie of its shadow.
  const sunLeft = sun.dir[0] * cosYaw - sun.dir[2] * sinYaw < 0;
  const treeDark = css(hazeMix([13, 28, 36], [20, 40, 40], sun.warmth));
  const treeLit = css(hazeMix([44, 70, 92], [104, 122, 84], sun.warmth));
  const treeShadow = `rgba(16,26,62,${lerp(0.2, 0.3, sun.warmth).toFixed(2)})`;
  const ringGlow = `rgba(240,128,60,${lerp(0.34, 0.26, sun.warmth).toFixed(2)})`;

  const drawItem = (item: Item): void => {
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
      case 'ring': {
        // The build line: a thin bright line with a soft glow, following the contour at the height reached.
        const a = project(camera, item.a.x, item.a.y, item.a.z);
        const b = project(camera, item.b.x, item.b.y, item.b.z);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.strokeStyle = ringGlow;
        ctx.lineWidth = Math.max(4, 6 * unit);
        ctx.stroke();
        ctx.strokeStyle = '#ffc089';
        ctx.lineWidth = Math.max(1.1, 1.5 * unit);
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
        drawTree(ctx, p.sx, p.sy, tree.size * 21 * unit * p.k, treeDark, treeLit, sunLeft, treeShadow);
        return;
      }
      case 'camp': {
        const p = project(camera, item.site.x, item.site.y, item.site.z);
        const size = unit * p.k;
        const age = frame.tentAge[item.slot] ?? -1;
        ctx.save();
        ctx.translate(p.sx, p.sy);
        if (age < 0) {
          ctx.scale(size, size);
          ctx.strokeStyle = 'rgba(214,228,255,0.7)';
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
          ctx.beginPath();
          ctx.moveTo(-11, 0);
          ctx.lineTo(0, -15);
          ctx.lineTo(11, 0);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = NAVY;
          ctx.beginPath();
          ctx.moveTo(-3.5, 0);
          ctx.lineTo(0, -8);
          ctx.lineTo(3.5, 0);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = CREAM;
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
        return;
      }
      case 'flag': {
        const p = project(camera, 0, HEIGHT_SCALE, 0);
        const size = unit * p.k;
        ctx.save();
        ctx.globalAlpha = built >= 0.999 ? 1 : 0.75;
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
        const size = unit * p.k;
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
      case 'carve': {
        const a = project(camera, item.a.x, item.a.y, item.a.z);
        const b = project(camera, item.b.x, item.b.y, item.b.z);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        // A groove in the snow: a cool shadow under a bright line.
        ctx.strokeStyle = 'rgba(60,84,150,0.45)';
        ctx.lineWidth = 4.6 * unit;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.96)';
        ctx.lineWidth = 2.6 * unit;
        ctx.stroke();
        return;
      }
      case 'snow': {
        const p = project(camera, item.p.x, item.p.y, item.p.z);
        ctx.fillStyle = `rgba(255,255,255,${Math.max(0, item.o).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(p.sx + item.dx * unit, p.sy + item.dy * unit, Math.max(0.5, item.r * unit), 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      case 'hiker': {
        const p = project(camera, hikerPoint.x, hikerPoint.y, hikerPoint.z);
        const next = trailPoint(TRAIL, Math.min(1, frame.hiker + 0.01));
        const q = project(camera, next.x, next.y, next.z);
        drawHiker(ctx, p.sx, p.sy, Math.max(0.62, unit) * p.k, q.sx >= p.sx ? 1 : -1, frame.stride);
        return;
      }
      case 'rider': {
        if (!riderPoint) return;
        const p = project(camera, riderPoint.x, riderPoint.y, riderPoint.z);
        drawRider(ctx, p.sx, p.sy, Math.max(0.62, unit) * p.k, riderPose.flip, riderPose.tilt, riderPose.squash, riderPose.lean);
        return;
      }
    }
  };

  const order = gridOrder(camera.yaw);
  const hazeR = haze[0];
  const hazeG = haze[1];
  const hazeB = haze[2];

  // ── The landscape around the mountain: far side first, the part in front of the mountain afterwards ──
  const landTerrain = LAND[detail]!;
  const ln = landTerrain.n;
  const lcells = ln - 1;
  const lstep = (2 * OUTER_HALF) / lcells;
  const landXY = bufferFor(ln, 0);
  projectGrid(landTerrain, camera, landXY.px, landXY.py);
  const lx = landXY.px;
  const ly = landXY.py;
  const blockLo = (lcells * (OUTER_HALF - 1)) / (2 * OUTER_HALF);
  const blockHi = (lcells * (OUTER_HALF + 1)) / (2 * OUTER_HALF);
  // Level ground always faces the camera, so the winding of a level square tells us which sign is "towards us".
  const flatA = project(camera, 0, 0, 0);
  const flatB = project(camera, 1, 0, 0);
  const flatD = project(camera, 0, 0, 1);
  const landFront = Math.sign((flatB.sx - flatA.sx) * (flatD.sy - flatA.sy) - (flatD.sx - flatA.sx) * (flatB.sy - flatA.sy)) || 1;
  const outerAscending = order.outer === 'i' ? order.iAscending : order.jAscending;
  const drawLand = (inFront: boolean): void => {
    for (let outer = 0; outer < lcells; outer++) {
      const o = outerAscending ? outer : lcells - 1 - outer;
      // "In front" means nearer the camera than the whole of the mountain's own grid.
      const isFront = outerAscending ? o >= blockHi : o < blockLo;
      if (isFront !== inFront) continue;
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
        if (((bx - ax) * (dy - ay) - (dx - ax) * (by - ay)) * landFront <= 0 && ((dx - cx) * (by - cy) - (bx - cx) * (dy - cy)) * landFront <= 0) continue;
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
    }
  };
  drawLand(false);

  // ── The mountain, far to near ──
  const terrain = PEAK[detail]!;
  const n = terrain.n;
  const cells = n - 1;
  const step = 2 / cells;
  const heights = terrain.heights;
  const peakXY = bufferFor(n, 1);
  projectGrid(terrain, camera, peakXY.px, peakXY.py);
  const px = peakXY.px;
  const py = peakXY.py;
  const frontSign = landFront;
  const perBucket = cells / BUCKETS; // 2 at full detail, 1 at half, 0.5 at quarter
  const drawBucket = (bucket: number): void => {
    const fixed = STATIC[bucket]!;
    for (let q = 0; q < fixed.length; q++) drawItem(fixed[q]!);
    const dynamic = moving.get(bucket);
    if (dynamic) for (let q = 0; q < dynamic.length; q++) drawItem(dynamic[q]!);
  };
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
        (((bx - ax) * (dy - ay) - (dx - ax) * (by - ay)) * frontSign > 0 || ((dx - cx) * (by - cy) - (bx - cx) * (dy - cy)) * frontSign > 0) &&
        !(Math.min(ax, bx, cx, dx) > width || Math.max(ax, bx, cx, dx) < 0 || Math.min(ay, by, cy, dy) > height)
      ) {
        // Each cell is drawn a fraction of a pixel oversize so no hairline shows between neighbours.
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
      // Everything standing here. A bucket is drawn after the nearest of the cells that share it.
      if (perBucket >= 1) {
        const lastI = order.iAscending ? i % perBucket === perBucket - 1 : i % perBucket === 0;
        const lastJ = order.jAscending ? j % perBucket === perBucket - 1 : j % perBucket === 0;
        if (lastI && lastJ) drawBucket(Math.floor(j / perBucket) * BUCKETS + Math.floor(i / perBucket));
      } else {
        const per = Math.round(1 / perBucket);
        for (let fj = 0; fj < per; fj++) for (let fi = 0; fi < per; fi++) drawBucket((j * per + fj) * BUCKETS + i * per + fi);
      }
    }
  }

  drawLand(true);

  // ── "+N" for a small win, rising from the hiker ──
  if (frame.floats.length > 0) {
    const p = project(camera, hikerPoint.x, hikerPoint.y, hikerPoint.z);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 ${Math.round(22 * Math.max(0.8, unit))}px 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif`;
    ctx.lineJoin = 'round';
    for (const label of frame.floats) {
      const t = clamp01(label.age);
      const rise = t < 0.18 ? lerp(8, 0, t / 0.18) : lerp(0, -30, (t - 0.18) / 0.82);
      ctx.globalAlpha = t < 0.18 ? t / 0.18 : 1 - (t - 0.18) / 0.82;
      ctx.lineWidth = 4;
      ctx.strokeStyle = NAVY;
      ctx.strokeText(label.text, p.sx, p.sy - 44 * unit + rise);
      ctx.fillStyle = '#ffb37a';
      ctx.fillText(label.text, p.sx, p.sy - 44 * unit + rise);
    }
    ctx.globalAlpha = 1;
  }
  return rebuilt;
}

/** Progress thresholds of the three tented camps, in slot order. */
export const TENT_THRESHOLDS: readonly number[] = CAMPS.slice(1, 4).map((camp) => camp.at);
export { TRAIL as SCENE_TRAIL, FINE as SCENE_TERRAIN };
