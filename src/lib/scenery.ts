/**
 * Everything in the scene that is generated rather than hand-placed: background
 * ranges, strata lines, the snow line, trees and stars. All seeded, so the
 * picture is the same on every load.
 */
import { interpolateRgb } from 'd3-interpolate';
import { area, curveBasis, curveCatmullRom, curveLinear, line } from 'd3-shape';
import { CAMPS } from './camps';
import {
  LEFT_EDGE, RIGHT_EDGE, SCENE, clamp01, leftEdgeAt, rightEdgeAt, round1, seeded, trailPosition,
} from './mountain';
import type { Pt } from './mountain';

export interface Range {
  /** 0 = farthest … 1 = nearest. Drives haze and parallax. */
  depth: number;
  path: string;
  /** Rock colour before haze is applied. */
  color: string;
}

function ridge(seed: number, baseline: number, height: number, peaks: number, jagged: boolean): Pt[] {
  const random = seeded(seed);
  const phases = [random() * 6.28, random() * 6.28, random() * 6.28];
  const points: Pt[] = [];
  const from = -90;
  const to = SCENE.width + 90;
  const count = jagged ? peaks * 2 : peaks * 4;
  for (let i = 0; i <= count; i++) {
    const x = from + ((to - from) * i) / count;
    const u = (x / SCENE.width) * peaks;
    const swell =
      0.55 * Math.sin(u * 1.9 + phases[0]!) + 0.3 * Math.sin(u * 4.3 + phases[1]!) + 0.15 * Math.sin(u * 9.1 + phases[2]!);
    const tooth = jagged ? (i % 2 === 0 ? -0.35 : 0.35) + (random() - 0.5) * 0.5 : (random() - 0.5) * 0.12;
    // Keep the middle of the picture lower so the main peak stands clear.
    const centre = 1 - 0.55 * Math.exp(-(((x - SCENE.summitX) / 260) ** 2));
    points.push({ x, y: baseline - height * centre * (0.55 + 0.45 * (swell + tooth)) });
  }
  return points;
}

/** Three ranges behind the main peak, farthest first. */
export const RANGES: readonly Range[] = [
  { depth: 0, seed: 71, baseline: 322, height: 118, peaks: 5, jagged: false, color: '#3a4a7a' },
  { depth: 0.5, seed: 29, baseline: 362, height: 122, peaks: 6, jagged: true, color: '#243560' },
  { depth: 1, seed: 53, baseline: 398, height: 96, peaks: 8, jagged: true, color: '#16244a' },
].map(({ depth, seed, baseline, height, peaks, jagged, color }) => ({
  depth,
  color,
  path:
    area<Pt>()
      .x((p) => round1(p.x))
      .y0(SCENE.height + 20)
      .y1((p) => round1(p.y))
      .curve(jagged ? curveLinear : curveCatmullRom.alpha(0.5))(ridge(seed, baseline, height, peaks, jagged)) ?? '',
}));

export interface Contour {
  /** Height of the line; it belongs to the built mountain once the build line is above it. */
  y: number;
  path: string;
}

/** Strata: gently uneven lines across the peak every 22 units of height. */
export const CONTOURS: readonly Contour[] = (() => {
  const random = seeded(404);
  const contours: Contour[] = [];
  for (let y = SCENE.baseY - 22; y > SCENE.summitY + 16; y -= 22) {
    const from = leftEdgeAt(y) + 1;
    const to = rightEdgeAt(y) - 1;
    const pieces = Math.max(3, Math.round((to - from) / 70));
    const points: Pt[] = [];
    for (let i = 0; i <= pieces; i++) {
      const edge = i === 0 || i === pieces;
      points.push({ x: from + ((to - from) * i) / pieces, y: y + (edge ? 0 : (random() - 0.5) * 7) });
    }
    contours.push({ y, path: line<Pt>((p) => round1(p.x), (p) => round1(p.y)).curve(curveBasis)(points) ?? '' });
  }
  return contours;
})();

/** Height of the permanent snow line. */
export const SNOW_LINE_Y = 176;

/** The snow cap: both edges above the snow line, closed by a ragged lower edge. */
export const SNOW_CAP: readonly Pt[] = (() => {
  const random = seeded(88);
  const left = LEFT_EDGE.filter((p) => p.y < SNOW_LINE_Y);
  const right = RIGHT_EDGE.filter((p) => p.y < SNOW_LINE_Y - 8);
  const start: Pt = { x: rightEdgeAt(SNOW_LINE_Y - 8), y: SNOW_LINE_Y - 8 };
  const end: Pt = { x: leftEdgeAt(SNOW_LINE_Y), y: SNOW_LINE_Y };
  const teeth: Pt[] = [];
  const count = 9;
  for (let i = 1; i < count; i++) {
    const t = i / count;
    const y = start.y + (end.y - start.y) * t + (i % 2 === 1 ? -(14 + random() * 22) : 6 + random() * 14);
    const lo = leftEdgeAt(y) + 3;
    const hi = rightEdgeAt(y) - 3;
    const x = start.x + (end.x - start.x) * t + (random() - 0.5) * 8;
    teeth.push({ x: Math.min(hi, Math.max(lo, x)), y });
  }
  // Clockwise: up the left edge to the summit, down the right edge, back along the ragged line.
  return [...left].reverse().concat(right.slice(1), [start], teeth, [end]);
})();

export interface Tree extends Pt {
  size: number;
}

/** Trees thin out and shrink with height, and stop at the tree line. */
export const TREE_LINE_Y = 232;
export const TREES: readonly Tree[] = (() => {
  const random = seeded(606);
  const trees: Tree[] = [];
  for (let i = 0; i < 170; i++) {
    const y = TREE_LINE_Y + random() * (SCENE.baseY - 2 - TREE_LINE_Y);
    const lo = leftEdgeAt(y) + 16;
    const hi = rightEdgeAt(y) - 16;
    const x = lo + random() * (hi - lo);
    const low = (y - TREE_LINE_Y) / (SCENE.baseY - TREE_LINE_Y); // 0 at the tree line, 1 at the base
    const keep = random() < low ** 1.5;
    const onTrail = Math.abs(x - trailXAt(y)) < 15;
    if (hi > lo && keep && !onTrail) trees.push({ x: round1(x), y: round1(y), size: round1(6 + 9 * low + random() * 2) });
  }
  return trees.sort((a, b) => a.y - b.y);
})();

function trailXAt(y: number): number {
  const progress = (SCENE.baseY - y) / (SCENE.baseY - SCENE.summitY);
  return trailPosition(progress).x;
}

export interface Star extends Pt {
  r: number;
  o: number;
}

export const STARS: readonly Star[] = (() => {
  const random = seeded(2027);
  return Array.from({ length: 70 }, () => ({
    x: round1(random() * SCENE.width),
    y: round1(random() * 215),
    r: round1(0.5 + random() * 1.1),
    o: round1(0.35 + random() * 0.6),
  }));
})();

/** Where each camp sits on the trail (the summit is the flag). */
export const CAMP_SITES: readonly (Pt & { index: number; name: string; at: number })[] = CAMPS.map((camp) => {
  const p = trailPosition(camp.at);
  return { index: camp.index, name: camp.name, at: camp.at, x: round1(p.x), y: round1(p.y) };
});

export interface Sky {
  /** Gradient stops, top of the sky first. */
  stops: { offset: number; color: string }[];
  starOpacity: number;
  /** Centre height of the sun's glow; below the horizon at night. */
  sunY: number;
  sunOpacity: number;
  /** Colour of the air at the horizon, used to haze distant ranges. */
  haze: string;
}

const NIGHT = ['#050b1a', '#0a1530', '#14224a', '#252a57', '#3d3564'];
const SUNRISE = ['#1b3a72', '#3f66a6', '#8d9fcb', '#f0b08a', '#ffd9a0'];
const OFFSETS = [0, 0.35, 0.62, 0.84, 1];

/** The sky for a progress of 0–1: deep night at the trailhead, sunrise at the summit. */
export function skyFor(progress: number): Sky {
  const p = clamp01(progress);
  // Hold the night a little at the start and let the colour arrive late, as dawn does.
  const light = p * p * (3 - 2 * p);
  const stops = OFFSETS.map((offset, i) => ({ offset, color: interpolateRgb(NIGHT[i]!, SUNRISE[i]!)(light) }));
  return {
    stops,
    starOpacity: round1(Math.max(0, 1 - light * 1.25) * 10) / 10,
    sunY: round1(452 - light * 132),
    sunOpacity: Math.round((0.25 + 0.75 * light) * 100) / 100,
    haze: stops[3]!.color,
  };
}

/** A range's colour after haze: the farther it is, the closer it sits to the colour of the air. */
export function hazed(range: Range, sky: Sky): string {
  return interpolateRgb(sky.haze, range.color)(0.42 + 0.5 * range.depth);
}
