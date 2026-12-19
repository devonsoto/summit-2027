import { interpolateRgb } from 'd3-interpolate';
import { clamp01 } from './random';

export interface Sky {
  /** Gradient stops, top of the sky first. */
  stops: { offset: number; color: string }[];
  /** 0 at deep night, 1 at full sunrise. */
  light: number;
  starOpacity: number;
  /** Colour of the air at the horizon, used to haze distant terrain. */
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
  return { stops, light, starOpacity: Math.round(Math.max(0, 1 - light * 1.25) * 100) / 100, haze: stops[3]!.color };
}
