import { useEffect, useMemo, useRef, useState } from 'react';
import { easeBackOut, easeCubicInOut, easeCubicOut, easePolyInOut } from 'd3-ease';
import { curveLinear, curveMonotoneY } from 'd3-shape';
import { DURATION, prefersReducedMotion, returnDuration, rideDuration } from '../lib/motion';
import {
  SCENE, TRAIL, builtY, descentLine, leftEdgeAt, pathThrough, pointAlong, rightEdgeAt, round1, seeded, silhouette,
  toPoints, trailLengthAt, trailPointAtLength, trailUpTo, turnIndices,
} from '../lib/mountain';
import type { Pt } from '../lib/mountain';
import { percentBuilt } from '../lib/points';
import type { Celebration } from '../lib/reducer';
import { CAMP_SITES, CONTOURS, RANGES, SNOW_CAP, STARS, TREES, hazed, skyFor } from '../lib/scenery';

type RidePhase = 'ready' | 'ride' | 'stop';

interface Ride {
  line: Pt[];
  /** Position along the line at each turn apex, 0–1. */
  turns: number[];
  phase: RidePhase;
  /** Progress through the current phase, 0–1. */
  k: number;
  /** Position along the line, 0–1. */
  u: number;
  duration: number;
  /** Goals earn a slightly bigger moment than races. */
  big: boolean;
}

interface SceneView {
  /** How much of the mountain is drawn solid, 0–1. */
  built: number;
  /** Distance the hiker has walked along the trail. */
  hiker: number;
  walking: boolean;
  ride: Ride | null;
}

interface FloatLabel {
  id: number;
  text: string;
  x: number;
  y: number;
}

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
const rideEase = easePolyInOut.exponent(1.8);
const heightToProgress = (y: number): number => (SCENE.baseY - y) / (SCENE.baseY - SCENE.summitY);

const OUTLINE = pathThrough(silhouette(), curveLinear) + 'Z';
const SHADE = toPoints([
  ...silhouette().filter((p) => p.x >= SCENE.summitX),
  { x: 668, y: 400 }, { x: 640, y: 318 }, { x: 652, y: 262 }, { x: 618, y: 196 }, { x: 628, y: 138 }, { x: 606, y: 100 },
]);
const FULL_TRAIL = pathThrough(TRAIL, curveMonotoneY);
const SNOW = toPoints(SNOW_CAP);
const SNOW_SHADE = toPoints(SNOW_CAP.filter((p) => p.x >= SCENE.summitX - 4).concat([{ x: 612, y: 150 }, { x: 606, y: 104 }]));
const FOREGROUND: { x: number; h: number }[] = [
  { x: 28, h: 74 }, { x: 78, h: 52 }, { x: 132, h: 38 }, { x: 1074, h: 40 }, { x: 1128, h: 58 }, { x: 1182, h: 80 },
];

/** Fixed directions for the snow thrown at each turn (index → velocity), so every run looks the same. */
const SPRAY: { vx: number; vy: number; r: number }[] = (() => {
  const random = seeded(909);
  return Array.from({ length: 12 }, () => ({ vx: 22 + random() * 46, vy: -(26 + random() * 52), r: 1.4 + random() * 1.9 }));
})();

function Tent({ x, y, reached }: { x: number; y: number; reached: boolean }) {
  return reached ? (
    <g transform={`translate(${x} ${y})`} className="camp is-reached">
      <polygon points="-11,0 0,-15 11,0" fill="#f0803c" />
      <polygon points="-3.5,0 0,-8 3.5,0" fill="#0b1730" />
      <line x1="0" y1="-15" x2="0" y2="-23" stroke="#f6f4ee" strokeWidth="1.4" strokeLinecap="round" />
      <polygon points="0,-23 8,-20.5 0,-18" fill="#f6f4ee" />
    </g>
  ) : (
    <g transform={`translate(${x} ${y})`} className="camp">
      <polygon points="-11,0 0,-15 11,0" />
    </g>
  );
}

interface Props {
  progress: number;
  /** Points earned; a rise without a celebration gets a small "+N" at the hiker. */
  earned: number;
  celebration: Celebration | null;
  /** Bumped by the "Drop in from the summit" button. */
  replay: number;
}

export function MountainScene({ progress, earned, celebration, replay }: Props) {
  const [view, setView] = useState<SceneView>(() => ({ built: progress, hiker: trailLengthAt(progress), walking: false, ride: null }));
  const [skip, setSkip] = useState(0);
  const [floats, setFloats] = useState<FloatLabel[]>([]);
  const viewRef = useRef(view);
  const svgRef = useRef<SVGSVGElement>(null);
  const handledSeq = useRef(celebration?.seq ?? 0);
  const handledReplay = useRef(replay);
  const seq = celebration?.seq ?? 0;
  const big = celebration?.kind === 'goal';

  // ── The script: climb to the new height, then (for a goal or race) drop in, stop, and walk back up.
  useEffect(() => {
    const apply = (next: SceneView) => {
      viewRef.current = next;
      setView(next);
    };
    const target = trailLengthAt(progress);
    const settled: SceneView = { built: progress, hiker: target, walking: false, ride: null };
    const wantsRide = seq > handledSeq.current || replay > handledReplay.current;

    if (prefersReducedMotion()) {
      // No travel animation: jump straight to the new state.
      handledSeq.current = seq;
      handledReplay.current = replay;
      apply(settled);
      return;
    }

    let cancelled = false;
    let frame = 0;
    const tween = (ms: number, draw: (k: number) => void) =>
      new Promise<void>((resolve) => {
        let started: number | null = null;
        const tick = (now: number) => {
          if (cancelled) return;
          started ??= now;
          const k = Math.min(1, (now - started) / ms);
          draw(k);
          if (k < 1) frame = requestAnimationFrame(tick);
          else resolve();
        };
        frame = requestAnimationFrame(tick);
      });

    void (async () => {
      const from = viewRef.current;
      if (from.ride) apply({ ...from, ride: null });
      if (Math.abs(from.hiker - target) > 0.01 || from.built !== progress) {
        // The hiker walks the trail at an even pace; the mountain is built up to wherever he is standing.
        const distance = Math.abs(target - from.hiker);
        const ms = Math.max(500, Math.min(DURATION.climb, 380 + distance * 4));
        await tween(ms, (k) => {
          const e = easeCubicInOut(k);
          const hiker = lerp(from.hiker, target, e);
          const built = from.hiker === target ? lerp(from.built, progress, e) : heightToProgress(trailPointAtLength(hiker).y);
          apply({ built, hiker, walking: true, ride: null });
        });
      }
      apply(settled);
      if (!wantsRide) return;

      handledSeq.current = seq;
      handledReplay.current = replay;
      const line = descentLine(progress);
      const last = Math.max(1, line.length - 1);
      const base = { line, turns: turnIndices(line).map((i) => i / last), duration: rideDuration(SCENE.baseY - builtY(progress)), big };
      // Anticipation: crouch before the drop.
      await tween(DURATION.ready, (k) => apply({ ...settled, ride: { ...base, phase: 'ready', k, u: 0 } }));
      // Ease into speed, carve, ease out towards the run-out.
      await tween(base.duration, (k) => apply({ ...settled, ride: { ...base, phase: 'ride', k, u: rideEase(k) } }));
      // Follow-through: a sliding stop that throws snow, then settles.
      await tween(DURATION.stop, (k) => apply({ ...settled, ride: { ...base, phase: 'stop', k, u: 1 } }));
      await tween(DURATION.pause, () => undefined);
      await tween(returnDuration(target), (k) => apply({ ...settled, hiker: lerp(0, target, easeCubicInOut(k)), walking: true }));
      apply(settled);
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [progress, seq, replay, skip, big]);

  // ── A descent never blocks anything, and Escape or a click on the scene ends it early.
  const riding = view.ride !== null;
  useEffect(() => {
    if (!riding) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setSkip((n) => n + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [riding]);

  // ── Small wins get a small response: "+1" rises from the hiker once he has taken his steps.
  const previousEarned = useRef(earned);
  const handledFloatSeq = useRef(seq);
  useEffect(() => {
    const gained = earned - previousEarned.current;
    previousEarned.current = earned;
    const celebrated = seq !== handledFloatSeq.current;
    handledFloatSeq.current = seq;
    if (gained <= 0 || celebrated || prefersReducedMotion()) return;
    const at = trailPointAtLength(trailLengthAt(progress));
    const label: FloatLabel = { id: Date.now() + Math.random(), text: `+${gained}`, x: round1(at.x), y: round1(at.y - 40) };
    const show = window.setTimeout(() => setFloats((list) => [...list, label]), 450);
    const hide = window.setTimeout(() => setFloats((list) => list.filter((f) => f.id !== label.id)), 450 + DURATION.float);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
      setFloats((list) => list.filter((f) => f.id !== label.id));
    };
  }, [earned, seq, progress]);

  // ── Gentle parallax: far ranges drift less than near ones as the pointer or the page moves.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || prefersReducedMotion()) return;
    let frame = 0;
    let px = 0;
    let sy = 0;
    const paint = () => {
      frame = 0;
      svg.style.setProperty('--px', px.toFixed(3));
      svg.style.setProperty('--sy', sy.toFixed(3));
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(paint);
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      px = Math.max(-1, Math.min(1, (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1));
      schedule();
    };
    const onScroll = () => {
      sy = Math.max(0, Math.min(1, window.scrollY / Math.max(1, svg.clientHeight)));
      schedule();
    };
    window.addEventListener('pointermove', onPointer, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('scroll', onScroll);
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, []);

  const sky = useMemo(() => skyFor(view.built), [view.built]);
  const lineY = builtY(view.built);
  const hiker = trailPointAtLength(view.hiker);
  const percent = percentBuilt(progress);
  const summitReached = view.built >= 0.999;
  const builtTrail = useMemo(() => pathThrough(trailUpTo(view.built), curveLinear), [view.built]);

  // ── Rider pose, carved line, snow and camera for the current frame of a descent.
  let rider: { x: number; y: number; tilt: number; flip: 1 | -1; squash: number; lean: number } | null = null;
  let carved = '';
  let camera = '';
  const snow: { x: number; y: number; r: number; o: number }[] = [];
  if (view.ride) {
    const { line, turns, phase, k, u, duration } = view.ride;
    const at = pointAlong(line, u);
    const headingLeft = Math.abs(at.angle) > 90;
    const raw = headingLeft ? (at.angle > 0 ? at.angle - 180 : at.angle + 180) : at.angle;
    const flip: 1 | -1 = headingLeft ? -1 : 1;
    let tilt = Math.max(-40, Math.min(40, raw));
    let squash = 1;
    let lean = 0;
    if (phase === 'ready') {
      squash = 1 - 0.24 * easeCubicOut(k); // crouch
      lean = -6 * easeCubicOut(k);
      tilt *= easeCubicOut(k);
    } else if (phase === 'ride') {
      squash = 0.8 + 0.12 * Math.min(1, k * 6); // spring up out of the crouch, stay low
      lean = 5;
    } else {
      tilt *= 1 - easeCubicOut(k); // board swings flat across the slope
      squash = 0.8 + 0.2 * easeBackOut(k); // settle with a little overshoot
      lean = -10 * (1 - easeCubicOut(k));
    }
    rider = { x: at.x, y: at.y, tilt, flip, squash, lean };

    const upTo = Math.floor(u * (line.length - 1));
    carved = pathThrough([...line.slice(0, upTo + 1), at], curveLinear);

    // Snow thrown at each turn that has been passed.
    const elapsed = phase === 'ready' ? 0 : phase === 'ride' ? u * duration : duration + k * DURATION.stop;
    turns.forEach((turnU, turnIndex) => {
      const age = elapsed - turnU * duration;
      if (age <= 0 || age > 620) return;
      const origin = pointAlong(line, turnU);
      const side = turnIndex % 2 === 0 ? 1 : -1;
      for (let j = 0; j < 6; j++) {
        const s = SPRAY[(turnIndex * 5 + j) % SPRAY.length]!;
        const t = age / 1000;
        snow.push({
          x: origin.x + side * s.vx * t,
          y: origin.y + s.vy * t + 150 * t * t,
          r: s.r * (1 - age / 780),
          o: 0.95 * (1 - age / 620),
        });
      }
    });
    // A thin plume behind the board while moving.
    if (phase === 'ride' && u > 0.01) {
      for (let j = 1; j <= 5; j++) {
        const behind = pointAlong(line, u - j * 0.012);
        snow.push({ x: behind.x - flip * j * 1.5, y: behind.y - 2 - j * 1.6, r: 2.8 - j * 0.4, o: 0.8 - j * 0.13 });
      }
    }
    // The stop: one wide fan of snow.
    if (phase === 'stop') {
      const age = k * DURATION.stop;
      for (let j = 0; j < SPRAY.length; j++) {
        const s = SPRAY[j]!;
        const t = age / 1000;
        snow.push({ x: at.x + flip * (8 + s.vx * 1.25 * t), y: at.y - 2 + s.vy * 1.1 * t + 170 * t * t, r: s.r * 1.15 * (1 - k * 0.8), o: 0.95 * (1 - k) });
      }
    }

    // Camera: ease in towards the rider and back out, a little closer for a goal than for a race.
    const reach = phase === 'ready' ? easeCubicOut(k) * 0.35 : phase === 'ride' ? 0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, k * 1.15)) : 0.35 * (1 - easeCubicOut(k));
    const zoom = 1 + (view.ride.big ? 0.14 : 0.09) * reach;
    const fx = lerp(SCENE.width / 2, at.x, 0.7);
    const fy = lerp(SCENE.height * 0.62, at.y, 0.5);
    camera = `translate(${round1((1 - zoom) * fx)} ${round1((1 - zoom) * fy)}) scale(${zoom.toFixed(4)})`;
  }

  return (
    <svg
      ref={svgRef}
      className={riding ? 'scene is-riding' : 'scene'}
      viewBox={`0 0 ${SCENE.width} ${SCENE.height}`}
      preserveAspectRatio="xMidYMax slice"
      role="img"
      aria-label={`A mountain, ${percent}% built. A hiker stands on the trail ${percent}% of the way to the summit flag.`}
      onClick={riding ? () => setSkip((n) => n + 1) : undefined}
    >
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          {sky.stops.map((stop) => (
            <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
          ))}
        </linearGradient>
        <radialGradient id="sun" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff1cf" stopOpacity="1" />
          <stop offset="0.16" stopColor="#ffd9a3" stopOpacity="0.9" />
          <stop offset="0.45" stopColor="#f6a45c" stopOpacity="0.4" />
          <stop offset="1" stopColor="#f0803c" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="rock" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8494b8" />
          <stop offset="0.55" stopColor="#56678f" />
          <stop offset="1" stopColor="#33456e" />
        </linearGradient>
        <clipPath id="built-clip">
          <rect x="0" y={round1(lineY)} width={SCENE.width} height={round1(SCENE.height - lineY)} />
        </clipPath>
        <clipPath id="peak-clip">
          <path d={OUTLINE} />
        </clipPath>
      </defs>

      <rect width={SCENE.width} height={SCENE.height} fill="url(#sky)" />
      <g opacity={sky.starOpacity}>
        {STARS.map((s, i) => (
          <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#f6f4ee" opacity={s.o} />
        ))}
      </g>
      <circle cx="292" cy={sky.sunY} r="190" fill="url(#sun)" opacity={sky.sunOpacity} />
      <circle cx="292" cy={sky.sunY} r="21" fill="#fff3d6" opacity={Math.max(0, sky.sunOpacity - 0.35)} />

      <g transform={camera || undefined}>
        {RANGES.map((range, i) => (
          <g key={i} className={`layer layer-${i}`}>
            <path d={range.path} fill={hazed(range, sky)} />
          </g>
        ))}

        {/* Blueprint: the part of the mountain that is not built yet. */}
        <path className="blueprint" d={OUTLINE} />
        <g clipPath="url(#peak-clip)">
          {CONTOURS.map((c) => (
            <path key={c.y} className="blueprint-contour" d={c.path} />
          ))}
        </g>
        <path className="blueprint-trail" d={FULL_TRAIL} />

        {/* Built mountain, revealed layer by layer from the base upward. */}
        <g clipPath="url(#built-clip)">
          <path d={OUTLINE} fill="url(#rock)" />
          <polygon points={SHADE} fill="#0b1730" opacity="0.3" />
          <g clipPath="url(#peak-clip)">
            {CONTOURS.map((c) => (
              <path key={c.y} className="strata" d={c.path} />
            ))}
          </g>
          <polygon points={SNOW} fill="#f6f4ee" />
          <polygon points={SNOW_SHADE} fill="#b9c6de" opacity="0.7" />
          <path d={OUTLINE} fill="none" stroke="#c9d3e6" strokeOpacity="0.35" strokeWidth="1.4" strokeLinejoin="round" />
        </g>
        {/* A tree appears whole once the ground it stands on is built, so the build line never slices one. */}
        {TREES.filter((t) => t.y >= lineY).map((t, i) => (
          <g key={i} transform={`translate(${t.x} ${t.y})`}>
            <polygon points={`${-t.size * 0.42},0 0,${-t.size * 1.15} ${t.size * 0.42},0`} fill="#13213f" />
            <polygon points={`${-t.size * 0.3},${-t.size * 0.55} 0,${-t.size * 1.5} ${t.size * 0.3},${-t.size * 0.55}`} fill="#192a4d" />
          </g>
        ))}
        <path className="trail" d={builtTrail} />

        {view.built > 0.004 && !summitReached && (
          <line className="build-line" x1={round1(leftEdgeAt(lineY))} x2={round1(rightEdgeAt(lineY))} y1={round1(lineY)} y2={round1(lineY)} />
        )}

        {/* Camps: an outline until reached, then a pitched tent. The trailhead is a signpost, the summit a flag. */}
        <g className="trailhead">
          <line x1="392" y1="401" x2="392" y2="382" />
          <polygon points="384,382 403,382 407,386 403,390 384,390" />
        </g>
        {CAMP_SITES.slice(1, 4).map((camp) => (
          <Tent key={camp.index} x={camp.x} y={camp.y} reached={view.built + 1e-9 >= camp.at} />
        ))}
        <g opacity={summitReached ? 1 : 0.5}>
          <line x1="611" y1="82" x2="611" y2="44" stroke="#f6f4ee" strokeWidth="2" strokeLinecap="round" />
          <polygon points="611,44 637,51.5 611,59" fill="#f0803c" />
        </g>

        {/* Snow on the ground, and a few near pines to frame the view. */}
        <path d="M-40 400 C 200 392, 420 404, 600 399 S 1000 394, 1240 401 V 440 H -40 Z" fill="#f6f4ee" />
        <g className="layer layer-front">
          {FOREGROUND.map((t) => (
            <g key={t.x} transform={`translate(${t.x} 412)`}>
              <polygon points={`${-t.h * 0.3},0 0,${-t.h} ${t.h * 0.3},0`} fill="#0b1730" />
              <polygon points={`${-t.h * 0.22},${-t.h * 0.45} 0,${-t.h * 1.25} ${t.h * 0.22},${-t.h * 0.45}`} fill="#0f1d3b" />
            </g>
          ))}
        </g>

        {view.ride && <path className="carve" d={carved} />}
        {snow.map((s, i) => (
          <circle key={i} cx={round1(s.x)} cy={round1(s.y)} r={round1(Math.max(0.5, s.r))} fill="#ffffff" opacity={round1(Math.max(0, s.o))} />
        ))}

        {rider ? (
          <g transform={`translate(${round1(rider.x)} ${round1(rider.y)}) scale(${rider.flip} 1) rotate(${round1(rider.tilt * rider.flip)})`} className="figure">
            <line x1="-13" y1="0" x2="13" y2="0" stroke="#f0803c" strokeWidth="3.6" strokeLinecap="round" />
            <g transform={`rotate(${round1(rider.lean)}) scale(${(2 - rider.squash).toFixed(3)} ${rider.squash.toFixed(3)})`}>
              <path d="M-5 -1 L-2 -9 L4 -9 L7 -1" fill="none" stroke="#0b1730" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M1 -9 L-1 -19" stroke="#0b1730" strokeWidth="5" strokeLinecap="round" />
              <path d="M-1 -17 L-9 -13 M-1 -17 L8 -15" stroke="#0b1730" strokeWidth="2.4" strokeLinecap="round" />
              <circle cx="-1.5" cy="-24" r="4" fill="#0b1730" />
            </g>
          </g>
        ) : (
          <g
            transform={`translate(${round1(hiker.x)} ${round1(hiker.y)}) scale(${hiker.facing} 1)`}
            className={view.walking ? 'figure hiker walking' : 'figure hiker'}
          >
            <ellipse cx="0" cy="1" rx="9" ry="2.2" fill="#0b1730" opacity="0.25" />
            <line className="leg leg-a" x1="0" y1="-13" x2="-4" y2="0" />
            <line className="leg leg-b" x1="0" y1="-13" x2="4" y2="0" />
            <g className="torso">
              <rect x="-7.5" y="-25" width="6" height="10" rx="2" fill="#f0803c" />
              <path d="M0 -13 L1 -24" stroke="#0b1730" strokeWidth="5.2" strokeLinecap="round" />
              <circle cx="1.5" cy="-29.5" r="4" fill="#0b1730" />
              <line x1="3" y1="-20" x2="9" y2="0" stroke="#0b1730" strokeWidth="1.3" strokeLinecap="round" />
            </g>
          </g>
        )}

        {floats.map((f) => (
          <text key={f.id} className="float-label" x={f.x} y={f.y} textAnchor="middle" aria-hidden="true">
            {f.text}
          </text>
        ))}
      </g>
    </svg>
  );
}
