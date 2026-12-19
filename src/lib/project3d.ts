/**
 * A small orbit camera: the mountain turns about its vertical axis (yaw) and
 * the camera looks down at it by a limited angle (pitch). Mild perspective.
 */
import { HEIGHT_SCALE, RADIUS } from './terrain';

export interface ViewAngle {
  /** Radians. 0 looks at the front face, where the trail runs. */
  yaw: number;
  /** Radians above the horizontal. */
  pitch: number;
}

export const PITCH_MIN = 0.12;
export const PITCH_MAX = 0.45;
export const DEFAULT_VIEW: ViewAngle = { yaw: 0, pitch: 0.25 };
/** How strongly near things are enlarged; 0 would be a flat (orthographic) view. */
export const PERSPECTIVE = 0.16;

const TAU = Math.PI * 2;

/** Yaw held in [0, 2π). */
export function normaliseYaw(yaw: number): number {
  if (!Number.isFinite(yaw)) return 0;
  const wrapped = yaw % TAU;
  return wrapped < 0 ? wrapped + TAU : wrapped;
}

export function clampPitch(pitch: number): number {
  if (!Number.isFinite(pitch)) return DEFAULT_VIEW.pitch;
  return Math.min(PITCH_MAX, Math.max(PITCH_MIN, pitch));
}

/** A stored or imported view, made safe; anything unusable becomes null (the default view). */
export function sanitiseView(value: unknown): ViewAngle | null {
  if (typeof value !== 'object' || value === null) return null;
  const { yaw, pitch } = value as { yaw?: unknown; pitch?: unknown };
  if (typeof yaw !== 'number' || typeof pitch !== 'number' || !Number.isFinite(yaw) || !Number.isFinite(pitch)) return null;
  return { yaw: normaliseYaw(yaw), pitch: clampPitch(pitch) };
}

/** Shortest signed turn from one yaw to another, in (-π, π]. */
export function yawDelta(from: number, to: number): number {
  let d = normaliseYaw(to) - normaliseYaw(from);
  if (d > Math.PI) d -= TAU;
  if (d <= -Math.PI) d += TAU;
  return d;
}

export interface Camera extends ViewAngle {
  /** Screen position of the world origin at ground level. */
  cx: number;
  cy: number;
  /** Pixels per world unit at the origin. */
  scale: number;
  sinYaw: number;
  cosYaw: number;
  sinPitch: number;
  cosPitch: number;
}

/** Share of the viewport's height that the peak fills. The rest is headroom for the flag and for the hiker when he stands on the summit. */
export const PEAK_SHARE = 0.72;

/**
 * Frame the mountain: the peak fills about three quarters of the height from
 * any angle, with room above the summit for its flag. Zooming keeps the summit
 * where it is and grows the mountain downward.
 */
export function makeCamera(view: ViewAngle, width: number, height: number, zoom = 1): Camera {
  const base = Math.max(1, Math.min((PEAK_SHARE * height) / HEIGHT_SCALE, (width * 0.47) / RADIUS));
  const scale = base * zoom;
  const yaw = normaliseYaw(view.yaw);
  const pitch = clampPitch(view.pitch);
  return {
    yaw,
    pitch,
    cx: width / 2,
    // Tilting down shows more ground, so the anchor rises a little to keep the foot of the trail in view.
    cy: height * (0.86 - 0.24 * (Math.sin(pitch) - Math.sin(DEFAULT_VIEW.pitch))) + (zoom - 1) * base * HEIGHT_SCALE,
    scale,
    sinYaw: Math.sin(yaw),
    cosYaw: Math.cos(yaw),
    sinPitch: Math.sin(pitch),
    cosPitch: Math.cos(pitch),
  };
}

export interface Projected {
  sx: number;
  sy: number;
  /** Larger is nearer the camera. */
  depth: number;
  /** Local magnification from perspective (1 at the origin). */
  k: number;
}

/** World point to screen point. */
export function project(camera: Camera, x: number, y: number, z: number): Projected {
  const xr = x * camera.cosYaw - z * camera.sinYaw;
  const zr = x * camera.sinYaw + z * camera.cosYaw;
  const depth = zr * camera.cosPitch + y * camera.sinPitch;
  const k = 1 / (1 - depth * PERSPECTIVE);
  return {
    sx: camera.cx + camera.scale * k * xr,
    sy: camera.cy - camera.scale * k * (y * camera.cosPitch - zr * camera.sinPitch),
    depth,
    k,
  };
}

/** How far towards the camera a ground position is (the painter's sort key), before pitch. */
export function towardsCamera(camera: Camera, x: number, z: number): number {
  return x * camera.sinYaw + z * camera.cosYaw;
}

export interface GridOrder {
  /** Walk the x index upward (true) or downward (false) to go from far to near. */
  iAscending: boolean;
  jAscending: boolean;
  /** The axis more closely aligned with the view direction: it must be the outer loop. */
  outer: 'i' | 'j';
}

/**
 * Painter's order for a heightfield: a cell can only hide cells that are
 * farther from the camera along both grid axes, so drawing with each axis
 * running far-to-near is back-to-front. The axis nearest the view direction is
 * the outer loop, so whole far slices are finished before any nearer slice
 * starts and nothing far is ever painted over the edge of something near.
 */
export function gridOrder(yaw: number): GridOrder {
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  return { iAscending: sin >= 0, jAscending: cos >= 0, outer: Math.abs(sin) > Math.abs(cos) ? 'i' : 'j' };
}
