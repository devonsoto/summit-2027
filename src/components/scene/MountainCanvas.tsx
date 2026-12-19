import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { easeCubicInOut, easePolyInOut } from 'd3-ease';
import { DURATION, prefersReducedMotion, returnDuration, rideDuration } from '../../lib/motion';
import { percentBuilt } from '../../lib/points';
import { DEFAULT_VIEW, clampPitch, normaliseYaw, yawDelta } from '../../lib/project3d';
import type { ViewAngle } from '../../lib/project3d';
import { lerp } from '../../lib/random';
import type { Celebration } from '../../lib/reducer';
import { buildHeight, descentLine, progressAtLength, trailLengthAt, turnPositions } from '../../lib/terrain';
import { SCENE_TERRAIN, SCENE_TRAIL, TENT_THRESHOLDS, drawScene, warmScene } from './drawScene';
import type { Detail, RideFrame, SceneFrame } from './drawScene';

const rideEase = easePolyInOut.exponent(1.8);
const DRAG_THRESHOLD = 6;
const YAW_PER_PIXEL = 0.0085;
const PITCH_PER_PIXEL = 0.004;
/** If half-detail frames take longer than this on average, motion drops to quarter detail. */
const SLOW_FRAME_MS = 17;
/** How long everything must be still before the full-detail picture is drawn. */
const SETTLE_MS = 160;
/** A device that draws the full picture faster than this shows rides in full detail. */
const FAST_FULL_MS = 20;
/** A device that takes longer than this for the full picture stays at half detail even at rest. */
const SLOW_FULL_MS = 130;
/** The camera only swings round for a ride if the rider would otherwise be this far (radians) off to the side. */
const RIDE_VIEW_SLACK = 0.45;

interface Live {
  built: number;
  /** Distance the hiker has walked along the trail. */
  hiker: number;
  walking: boolean;
  ride: (RideFrame & { big: boolean }) | null;
  /** How far the camera has turned away from the user's angle to follow a ride. */
  swing: number;
  zoom: number;
  floats: { text: string; from: number }[];
  /** When each tent was pitched (ms), 0 for "long ago", null for "not reached". */
  tentAt: (number | null)[];
  width: number;
  height: number;
  dpr: number;
  dragging: boolean;
  /** True while a scripted animation (climb, ride, walk back) is running. */
  animating: boolean;
  lastMotion: number;
  /** Moving frames drawn so far. */
  moving: number;
  /** Typical cost of a full-detail frame, once measured. */
  fullMs: number;
  slowMs: number;
  frames: number;
  lastMs: number;
  lastDetail: Detail;
}

/** True when a saved view is meaningfully different from the default one. */
const isTurned = (view: ViewAngle | null): boolean =>
  view !== null && (Math.abs(yawDelta(DEFAULT_VIEW.yaw, view.yaw)) > 0.01 || Math.abs(view.pitch - DEFAULT_VIEW.pitch) > 0.01);

interface Props {
  progress: number;
  /** Points earned; a rise without a celebration gets a small "+N" at the hiker. */
  earned: number;
  celebration: Celebration | null;
  /** Bumped by the "Drop in from the summit" button. */
  replay: number;
  /** The angle the user last left the mountain at (null = the default view). */
  savedView: ViewAngle | null;
  onViewChange: (view: ViewAngle | null) => void;
}

declare global {
  interface Window {
    /** Timing of the scene's canvas draws, for performance checks. */
    __summitScene?: { frames: number; lastMs: number; averageMs: number; detail: number; yaw: number; pitch: number; riding: boolean };
  }
}

export function MountainCanvas({ progress, earned, celebration, replay, savedView, onViewChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<ViewAngle>(savedView ?? DEFAULT_VIEW);
  const live = useRef<Live>({
    built: progress, hiker: trailLengthAt(SCENE_TRAIL, progress), walking: false, ride: null, swing: 0, zoom: 1, floats: [],
    tentAt: TENT_THRESHOLDS.map((at) => (progress + 1e-9 >= at ? 0 : null)),
    width: 0, height: 0, dpr: 1, dragging: false, animating: false, lastMotion: -1e9, moving: 0, fullMs: 0, slowMs: 0, frames: 0, lastMs: 0, lastDetail: 0,
  });
  const [riding, setRiding] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [moved, setMoved] = useState(() => isTurned(savedView));
  const [skip, setSkip] = useState(0);
  const handledSeq = useRef(celebration?.seq ?? 0);
  const handledReplay = useRef(replay);
  const seq = celebration?.seq ?? 0;
  const big = celebration?.kind === 'goal';

  // ── Painting: at most once per animation frame, and only when something changed ──
  const scheduled = useRef(0);
  const keepAliveUntil = useRef(0);
  const settleTimer = useRef(0);
  const requestPaintRef = useRef<() => void>(() => undefined);
  const paintNow = useCallback((now: number) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const s = live.current;
    if (!canvas || !ctx || s.width === 0 || s.height === 0) return;

    // A tent is pitched the moment the build line passes its camp.
    TENT_THRESHOLDS.forEach((at, slot) => {
      const reached = s.built + 1e-9 >= at;
      if (reached && s.tentAt[slot] === null) {
        s.tentAt[slot] = prefersReducedMotion() ? 0 : now;
        keepAliveUntil.current = Math.max(keepAliveUntil.current, now + 500);
      }
      if (!reached) s.tentAt[slot] = null;
    });
    s.floats = s.floats.filter((f) => now - f.from < DURATION.float);

    // Full detail at rest; half while anything moves; a quarter if this device finds half too slow.
    const inMotion = s.dragging || s.animating || s.floats.length > 0 || now < keepAliveUntil.current;
    if (inMotion) s.lastMotion = now;
    // The full-detail picture is only drawn once things have been still for a moment, so it never interrupts a
    // gesture that is about to continue.
    const settling = !inMotion && now - s.lastMotion < SETTLE_MS;
    if (settling) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(requestPaintRef.current, SETTLE_MS + 20);
    }
    // A ride does not change the light, so on a device that draws the full picture quickly it is shown in full detail.
    const rideInFull = s.ride !== null && !s.dragging && s.fullMs > 0 && s.fullMs < FAST_FULL_MS;
    const detail: Detail = rideInFull ? 0 : inMotion || settling ? (s.slowMs > SLOW_FRAME_MS ? 2 : 1) : s.fullMs > SLOW_FULL_MS ? 1 : 0;
    const frame: SceneFrame = {
      width: s.width,
      height: s.height,
      dpr: s.dpr,
      view: { yaw: viewRef.current.yaw + s.swing, pitch: viewRef.current.pitch },
      zoom: s.zoom,
      built: s.built,
      hiker: progressAtLength(SCENE_TRAIL, s.hiker),
      stride: s.walking ? s.hiker : null,
      ride: s.ride,
      floats: s.floats.map((f) => ({ text: f.text, age: (now - f.from) / DURATION.float })),
      tentAge: s.tentAt.map((t) => (t === null ? -1 : t === 0 ? Infinity : (now - t) / 1000)),
      detail,
    };
    const started = performance.now();
    const relit = drawScene(ctx, frame);
    const took = performance.now() - started;
    // Judge speed from frames drawn while moving, not ones that recomputed the light.
    if (!relit && detail === 0) s.fullMs = s.fullMs === 0 ? took : s.fullMs * 0.7 + took * 0.3;
    if (!relit && detail !== 0) {
      s.moving += 1;
      // The first few moving frames include warm-up, so they are not counted. A quarter-detail frame is
      // scaled up to what half detail would cost, so a device that speeds up can return to half detail.
      const asHalf = detail === 1 ? took : took * 2.2;
      if (s.moving > 3) s.slowMs = s.slowMs === 0 ? asHalf : s.slowMs * 0.85 + asHalf * 0.15;
    }
    s.frames += 1;
    s.lastMs = took;
    s.lastDetail = detail;
    window.__summitScene = {
      frames: s.frames, lastMs: took, averageMs: s.slowMs, detail, yaw: normaliseYaw(frame.view.yaw), pitch: frame.view.pitch, riding: s.ride !== null,
    };
  }, []);

  const requestPaint = useCallback(() => {
    if (scheduled.current !== 0) return;
    scheduled.current = requestAnimationFrame((now) => {
      scheduled.current = 0;
      paintNow(now);
      if (now < keepAliveUntil.current || live.current.floats.length > 0) requestPaint();
    });
  }, [paintNow]);
  requestPaintRef.current = requestPaint;

  // Shade the half-detail surface ahead of time, so the first drag does not start with a pause.
  useEffect(() => {
    const timer = window.setTimeout(() => warmScene(live.current.built), 400);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(settleTimer.current);
    };
  }, []);

  // ── Size the canvas to its box and the screen's pixel ratio ──
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const measure = () => {
      const s = live.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.round(canvas.clientWidth);
      const height = Math.round(canvas.clientHeight);
      if (width === s.width && height === s.height && dpr === s.dpr) return;
      s.width = width;
      s.height = height;
      s.dpr = dpr;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      requestPaint();
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(canvas);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      if (scheduled.current !== 0) cancelAnimationFrame(scheduled.current);
      scheduled.current = 0;
    };
  }, [requestPaint]);

  // A view restored from elsewhere (import, another tab) replaces the current one.
  const savedKey = savedView ? `${savedView.yaw}:${savedView.pitch}` : '';
  useEffect(() => {
    if (live.current.dragging) return;
    viewRef.current = savedView ?? DEFAULT_VIEW;
    setMoved(isTurned(savedView));
    requestPaint();
    // `savedKey` stands in for the saved view itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey, requestPaint]);

  // ── The script: climb to the new height, then (for a goal or race) drop in, stop, and walk back up ──
  useEffect(() => {
    const s = live.current;
    const target = trailLengthAt(SCENE_TRAIL, progress);
    const settle = () => {
      s.built = progress;
      s.hiker = target;
      s.walking = false;
      s.ride = null;
      s.swing = 0;
      s.zoom = 1;
      s.animating = false;
    };
    const wantsRide = seq > handledSeq.current || replay > handledReplay.current;

    if (prefersReducedMotion()) {
      // No travel and no camera moves: jump straight to the new state.
      handledSeq.current = seq;
      handledReplay.current = replay;
      settle();
      setRiding(false);
      requestPaint();
      return;
    }

    let cancelled = false;
    let frameId = 0;
    const tween = (ms: number, step: (k: number) => void) =>
      new Promise<void>((resolve) => {
        let started: number | null = null;
        const tick = (now: number) => {
          if (cancelled) return;
          s.animating = true;
          started ??= now;
          const k = Math.min(1, (now - started) / ms);
          step(k);
          paintNow(now);
          if (k < 1) frameId = requestAnimationFrame(tick);
          else resolve();
        };
        frameId = requestAnimationFrame(tick);
      });

    void (async () => {
      const from = { built: s.built, hiker: s.hiker, swing: s.swing, zoom: s.zoom };
      s.ride = null;
      setRiding(false);
      if (Math.abs(from.hiker - target) > 1e-4 || from.built !== progress || from.swing !== 0 || from.zoom !== 1) {
        // The hiker walks the trail at an even pace; the mountain is built up to wherever he is standing.
        const distance = Math.abs(target - from.hiker);
        const ms = Math.max(500, Math.min(DURATION.climb, 380 + distance * 900));
        await tween(ms, (k) => {
          const e = easeCubicInOut(k);
          s.hiker = lerp(from.hiker, target, e);
          s.built = from.hiker === target ? lerp(from.built, progress, e) : progressAtLength(SCENE_TRAIL, s.hiker);
          s.walking = true;
          s.swing = lerp(from.swing, 0, e);
          s.zoom = lerp(from.zoom, 1, e);
        });
      }
      settle();
      requestPaint();
      if (!wantsRide) return;

      handledSeq.current = seq;
      handledReplay.current = replay;
      const line = descentLine(SCENE_TERRAIN, progress);
      const drop = buildHeight(progress);
      const base = { line, turns: turnPositions(line), duration: rideDuration(drop * 360), stopMs: DURATION.stop, big };
      // Bring the face being ridden into view, but only as far as needed, and come back afterwards.
      const middle = line[Math.floor(line.length / 2)]!;
      const away = yawDelta(viewRef.current.yaw, Math.atan2(middle.x, middle.z));
      const swingTo = away - Math.max(-RIDE_VIEW_SLACK, Math.min(RIDE_VIEW_SLACK, away));
      const zoomTo = big ? 1.12 : 1.07;
      setRiding(true);
      // Anticipation: crouch before the drop.
      await tween(Math.max(DURATION.ready, Math.abs(swingTo) * 420), (k) => {
        s.ride = { ...base, phase: 'ready', k, u: 0 };
        s.swing = swingTo * easeCubicInOut(k);
        s.zoom = lerp(1, zoomTo, easeCubicInOut(k) * 0.4);
      });
      // Ease into speed, carve, ease out towards the run-out.
      await tween(base.duration, (k) => {
        s.ride = { ...base, phase: 'ride', k, u: rideEase(k) };
        s.zoom = lerp(1, zoomTo, 0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, k * 1.1)));
      });
      // Follow-through: a sliding stop that throws snow, then settles.
      await tween(DURATION.stop, (k) => {
        s.ride = { ...base, phase: 'stop', k, u: 1 };
      });
      await tween(DURATION.pause, () => undefined);
      const zoomFrom = s.zoom;
      s.ride = null;
      setRiding(false);
      await tween(returnDuration(target * 360), (k) => {
        const e = easeCubicInOut(k);
        s.hiker = lerp(0, target, e);
        s.walking = true;
        s.swing = swingTo * (1 - e);
        s.zoom = lerp(zoomFrom, 1, e);
      });
      settle();
      requestPaint();
    })();

    return () => {
      cancelled = true;
      s.animating = false;
      cancelAnimationFrame(frameId);
    };
  }, [progress, seq, replay, skip, big, paintNow, requestPaint]);

  // ── Escape ends a ride early (a click on the mountain does too, see below) ──
  useEffect(() => {
    if (!riding) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setSkip((n) => n + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [riding]);

  // ── Small wins get a small response: "+1" rises from the hiker once he has taken his steps ──
  const previousEarned = useRef(earned);
  const floatSeq = useRef(seq);
  useEffect(() => {
    const gained = earned - previousEarned.current;
    previousEarned.current = earned;
    const celebrated = seq !== floatSeq.current;
    floatSeq.current = seq;
    if (gained <= 0 || celebrated || prefersReducedMotion()) return;
    const timer = window.setTimeout(() => {
      live.current.floats.push({ text: `+${gained}`, from: performance.now() });
      requestPaint();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [earned, seq, requestPaint]);

  // ── Looking around: drag to turn (and tilt, with a mouse or pen); arrow keys do the same ──
  const drag = useRef<{ id: number; x: number; y: number; yaw: number; pitch: number; moved: boolean } | null>(null);
  const commitTimer = useRef(0);
  const commit = useCallback(
    (view: ViewAngle | null, delay = 0) => {
      window.clearTimeout(commitTimer.current);
      commitTimer.current = window.setTimeout(() => onViewChange(view), delay);
    },
    [onViewChange],
  );
  useEffect(() => () => window.clearTimeout(commitTimer.current), []);

  const setView = (yaw: number, pitch: number) => {
    viewRef.current = { yaw: normaliseYaw(yaw), pitch: clampPitch(pitch) };
    requestPaint();
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw: viewRef.current.yaw, pitch: viewRef.current.pitch, moved: false };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const dx = event.clientX - d.x;
    const dy = event.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      d.moved = true;
      live.current.dragging = true;
      setDragging(true);
      setMoved(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Capture is a nicety; dragging still works inside the canvas without it.
      }
    }
    // On touch, vertical movement belongs to the page scroll (touch-action: pan-y), so only a mouse or pen tilts.
    const pitch = event.pointerType === 'touch' ? d.pitch : d.pitch + dy * PITCH_PER_PIXEL;
    setView(d.yaw - dx * YAW_PER_PIXEL, pitch);
  };
  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    drag.current = null;
    if (d.moved) {
      live.current.dragging = false;
      setDragging(false);
      commit(viewRef.current);
      requestPaint(); // back to full detail
    } else if (!cancelled && live.current.ride) {
      setSkip((n) => n + 1); // a click (not a drag) on the mountain skips the ride
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    const { yaw, pitch } = viewRef.current;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [yaw + 0.14, pitch], ArrowRight: [yaw - 0.14, pitch], ArrowUp: [yaw, pitch + 0.06], ArrowDown: [yaw, pitch - 0.06],
    };
    if (event.key === 'Home') {
      event.preventDefault();
      reset();
      return;
    }
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    setMoved(true);
    setView(move[0], move[1]);
    commit(viewRef.current, 500);
  };

  const reset = () => {
    viewRef.current = DEFAULT_VIEW;
    setMoved(false);
    commit(null);
    requestPaint();
  };

  const percent = percentBuilt(progress);
  return (
    <div className="scene-wrap">
      <canvas
        ref={canvasRef}
        className={`scene${dragging ? ' is-dragging' : ''}${riding ? ' is-riding' : ''}`}
        role="img"
        tabIndex={0}
        aria-label={`A mountain, ${percent}% built. A hiker stands on the trail ${percent}% of the way to the summit flag.`}
        aria-describedby="scene-help"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endDrag(e, false)}
        onPointerCancel={(e) => endDrag(e, true)}
        onKeyDown={onKeyDown}
      />
      <p id="scene-help" className="visually-hidden">
        Drag sideways, or use the left and right arrow keys, to turn the mountain. Up and down arrows tilt the view. Home resets it.
      </p>
      {!moved && <p className="scene-hint" aria-hidden="true">Drag to look around</p>}
      {moved && (
        <button type="button" className="scene-reset" onClick={reset}>
          Reset view
        </button>
      )}
    </div>
  );
}
