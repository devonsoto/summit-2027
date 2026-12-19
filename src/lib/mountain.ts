/**
 * Geometry of the mountain scene, in SVG user units (viewBox 0 0 1200 420).
 * Pure and deterministic: D3 does the curve maths, React draws the result.
 */
import { curveCatmullRom, curveMonotoneY, line } from 'd3-shape';
import type { CurveFactory } from 'd3-shape';

export interface Pt {
  x: number;
  y: number;
}

export const SCENE = { width: 1200, height: 420, baseY: 400, summitY: 70, summitX: 600 } as const;

export const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
export const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Small seeded generator (mulberry32) so the scene is identical on every load. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Collects the points of a D3 curve instead of drawing it (béziers are sampled). */
class Sampler {
  readonly points: Pt[] = [];
  private x = 0;
  private y = 0;
  constructor(private readonly perCurve: number) {}
  moveTo(x: number, y: number): void {
    this.push(x, y);
  }
  lineTo(x: number, y: number): void {
    this.push(x, y);
  }
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void {
    const x0 = this.x;
    const y0 = this.y;
    for (let i = 1; i <= this.perCurve; i++) {
      const t = i / this.perCurve;
      const u = 1 - t;
      this.push(
        u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x,
        u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y,
      );
    }
  }
  quadraticCurveTo(x1: number, y1: number, x: number, y: number): void {
    const x0 = this.x;
    const y0 = this.y;
    this.bezierCurveTo(x0 + (2 / 3) * (x1 - x0), y0 + (2 / 3) * (y1 - y0), x + (2 / 3) * (x1 - x), y + (2 / 3) * (y1 - y), x, y);
  }
  closePath(): void {}
  arc(): void {}
  arcTo(): void {}
  rect(): void {}
  private push(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.points.push({ x, y });
  }
}

/** Run control points through a D3 curve and return the resulting polyline. */
export function flatten(points: readonly Pt[], curve: CurveFactory, perCurve = 10): Pt[] {
  const sampler = new Sampler(perCurve);
  // D3 only ever calls the path methods implemented above, so the sampler can stand in for a canvas context.
  line<Pt>((p) => p.x, (p) => p.y).curve(curve).context(sampler as unknown as CanvasRenderingContext2D)([...points]);
  return sampler.points;
}

/** SVG path data for control points drawn through a D3 curve. */
export function pathThrough(points: readonly Pt[], curve: CurveFactory): string {
  return line<Pt>((p) => round1(p.x), (p) => round1(p.y)).curve(curve)([...points]) ?? '';
}

export function toPoints(points: readonly Pt[]): string {
  return points.map((p) => `${round1(p.x)},${round1(p.y)}`).join(' ');
}

/** Break each straight edge into short pieces with a little seeded roughness; y stays strictly monotonic. */
function roughen(corners: readonly Pt[], seed: number): Pt[] {
  const random = seeded(seed);
  const out: Pt[] = [];
  for (let i = 0; i < corners.length - 1; i++) {
    const a = corners[i]!;
    const b = corners[i + 1]!;
    const pieces = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 20));
    for (let k = 0; k < pieces; k++) {
      const t = k / pieces;
      const jitter = k === 0 ? 0 : (random() - 0.5) * 5;
      out.push({ x: a.x + (b.x - a.x) * t + jitter, y: a.y + (b.y - a.y) * t });
    }
  }
  out.push({ ...corners[corners.length - 1]! });
  return out;
}

/** Summit down to the base, strictly descending (y increasing). */
export const LEFT_EDGE: readonly Pt[] = roughen(
  [{ x: 600, y: 70 }, { x: 560, y: 120 }, { x: 500, y: 205 }, { x: 450, y: 235 }, { x: 380, y: 300 }, { x: 300, y: 330 }, { x: 170, y: 400 }],
  11,
);
export const RIGHT_EDGE: readonly Pt[] = roughen(
  [{ x: 600, y: 70 }, { x: 640, y: 110 }, { x: 700, y: 170 }, { x: 760, y: 200 }, { x: 830, y: 270 }, { x: 930, y: 340 }, { x: 1040, y: 400 }],
  23,
);

/** Switchback corners, base to summit, strictly climbing (y decreasing). */
export const TRAIL: readonly Pt[] = [
  { x: 430, y: 400 }, { x: 560, y: 372 }, { x: 440, y: 340 }, { x: 600, y: 308 },
  { x: 500, y: 276 }, { x: 640, y: 246 }, { x: 545, y: 214 }, { x: 650, y: 184 },
  { x: 575, y: 152 }, { x: 628, y: 122 }, { x: 590, y: 96 }, { x: 600, y: 70 },
];

/** The trail as walked: the corners joined by a curve that never doubles back in height. */
export const TRAIL_PATH: readonly Pt[] = flatten(TRAIL, curveMonotoneY, 12);

const TRAIL_LENGTHS: readonly number[] = (() => {
  const lengths = [0];
  for (let i = 1; i < TRAIL_PATH.length; i++) {
    const a = TRAIL_PATH[i - 1]!;
    const b = TRAIL_PATH[i]!;
    lengths.push(lengths[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
  }
  return lengths;
})();

/** Total walking distance from trailhead to summit. */
export const TRAIL_LENGTH: number = TRAIL_LENGTHS[TRAIL_LENGTHS.length - 1]!;

/** Full silhouette, clockwise from the left foot. */
export function silhouette(): Pt[] {
  return [...LEFT_EDGE].reverse().concat(RIGHT_EDGE.slice(1));
}

/** y coordinate of the build line for a progress of 0–1. */
export function builtY(progress: number): number {
  return SCENE.baseY - clamp01(progress) * (SCENE.baseY - SCENE.summitY);
}

/** x on a polyline that is monotonic in y, at the given y (clamped to its ends). */
function xAtY(path: readonly Pt[], y: number): number {
  const first = path[0]!;
  const last = path[path.length - 1]!;
  const lo = Math.min(first.y, last.y);
  const hi = Math.max(first.y, last.y);
  const yy = Math.min(hi, Math.max(lo, y));
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    if (yy >= Math.min(a.y, b.y) && yy <= Math.max(a.y, b.y)) {
      if (a.y === b.y) return a.x;
      return a.x + ((yy - a.y) / (b.y - a.y)) * (b.x - a.x);
    }
  }
  return last.x;
}

export const leftEdgeAt = (y: number): number => xAtY(LEFT_EDGE, y);
export const rightEdgeAt = (y: number): number => xAtY(RIGHT_EDGE, y);

export interface TrailPosition extends Pt {
  /** +1 when the trail heads right at this point, -1 when it heads left. */
  facing: 1 | -1;
}

function facingAt(index: number): 1 | -1 {
  const a = TRAIL_PATH[Math.max(0, Math.min(TRAIL_PATH.length - 2, index))]!;
  const b = TRAIL_PATH[Math.max(1, Math.min(TRAIL_PATH.length - 1, index + 1))]!;
  return b.x >= a.x ? 1 : -1;
}

/** Where the hiker stands on the trail for a progress of 0–1: the point where the trail meets the build line. */
export function trailPosition(progress: number): TrailPosition {
  const y = builtY(progress);
  let index = 0;
  for (let i = 0; i < TRAIL_PATH.length - 1; i++) {
    if (y <= TRAIL_PATH[i]!.y && y >= TRAIL_PATH[i + 1]!.y) {
      index = i;
      break;
    }
  }
  return { x: xAtY(TRAIL_PATH, y), y, facing: facingAt(index) };
}

/** Distance walked along the trail to reach a progress of 0–1. */
export function trailLengthAt(progress: number): number {
  const y = builtY(progress);
  for (let i = 0; i < TRAIL_PATH.length - 1; i++) {
    const a = TRAIL_PATH[i]!;
    const b = TRAIL_PATH[i + 1]!;
    if (y <= a.y && y >= b.y) {
      const k = a.y === b.y ? 0 : (a.y - y) / (a.y - b.y);
      return TRAIL_LENGTHS[i]! + k * (TRAIL_LENGTHS[i + 1]! - TRAIL_LENGTHS[i]!);
    }
  }
  return TRAIL_LENGTH;
}

/** The point a given distance along the trail (path-length interpolation), for an even walking pace. */
export function trailPointAtLength(distance: number): TrailPosition {
  const s = Math.min(TRAIL_LENGTH, Math.max(0, Number.isFinite(distance) ? distance : 0));
  let i = 0;
  while (i < TRAIL_LENGTHS.length - 2 && TRAIL_LENGTHS[i + 1]! < s) i++;
  const a = TRAIL_PATH[i]!;
  const b = TRAIL_PATH[i + 1]!;
  const span = TRAIL_LENGTHS[i + 1]! - TRAIL_LENGTHS[i]!;
  const k = span === 0 ? 0 : (s - TRAIL_LENGTHS[i]!) / span;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, facing: facingAt(i) };
}

/** The part of the trail below the build line, base first. */
export function trailUpTo(progress: number): Pt[] {
  const end = trailPosition(progress);
  const points = TRAIL_PATH.filter((p) => p.y > end.y);
  points.push({ x: end.x, y: end.y });
  return points;
}

/**
 * A carved snowboard line from the hiker's spot down to the base: turn apexes
 * either side of the fall line, joined by a Catmull-Rom curve, held inside the silhouette.
 */
export function descentLine(progress: number): Pt[] {
  const start = trailPosition(progress);
  const drop = SCENE.baseY - start.y;
  const margin = 10;
  const endX = Math.min(
    rightEdgeAt(SCENE.baseY) - 60,
    Math.max(leftEdgeAt(SCENE.baseY) + 60, start.x + Math.min(170, 30 + drop * 0.5)),
  );
  const turns = Math.max(2, Math.round(drop / 38));
  const control: Pt[] = [{ x: start.x, y: start.y }];
  for (let i = 1; i < turns; i++) {
    const t = i / turns;
    const y = start.y + drop * t;
    const lo = leftEdgeAt(y) + margin;
    const hi = rightEdgeAt(y) - margin;
    // Wide turns high up, tighter ones on a short run so the line never doubles back flat.
    const amplitude = Math.min(46, drop * 0.3, Math.max(0, (hi - lo) * 0.2)) * Math.min(1, t * 4) * Math.min(1, (1 - t) * 4);
    const side = i % 2 === 1 ? 1 : -1;
    control.push({ x: start.x + (endX - start.x) * t + side * amplitude, y });
  }
  control.push({ x: endX, y: SCENE.baseY });

  let floor = start.y;
  return flatten(control, curveCatmullRom.alpha(0.5), 10).map((p) => {
    floor = Math.min(SCENE.baseY, Math.max(floor, p.y));
    const lo = leftEdgeAt(floor) + margin;
    const hi = rightEdgeAt(floor) - margin;
    return { x: lo <= hi ? Math.min(hi, Math.max(lo, p.x)) : (lo + hi) / 2, y: floor };
  });
}

/** Indices along a line where the rider changes direction (the apex of each turn). */
export function turnIndices(points: readonly Pt[]): number[] {
  const turns: number[] = [];
  let previous = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]!.x - points[i - 1]!.x;
    if (Math.abs(dx) < 0.05) continue;
    const direction = Math.sign(dx);
    if (previous !== 0 && direction !== previous) turns.push(i - 1);
    previous = direction;
  }
  return turns;
}

/** Point and heading (degrees) at t (0–1) along a list of points. */
export function pointAlong(points: readonly Pt[], t: number): Pt & { angle: number } {
  const last = points.length - 1;
  if (last < 1) return { x: points[0]?.x ?? 0, y: points[0]?.y ?? 0, angle: 0 };
  const f = clamp01(t) * last;
  const i = Math.min(last - 1, Math.floor(f));
  const a = points[i]!;
  const b = points[i + 1]!;
  const k = f - i;
  return {
    x: a.x + (b.x - a.x) * k,
    y: a.y + (b.y - a.y) * k,
    angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
  };
}
