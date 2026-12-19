import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { scaleLinear } from 'd3-scale';
import { area, curveStepAfter, line } from 'd3-shape';
import { CAMPS } from '../lib/camps';
import {
  MONTH_NAMES, YEAR, YEAR_END, YEAR_START, formatShort, isIn2027, toYMD, week2027Of,
} from '../lib/dates';
import { buildProfile, dayOfYear, describeProfile } from '../lib/profile';
import type { Step } from '../lib/profile';
import { useStore } from '../state/store';

const MARGIN = { top: 22, right: 92, bottom: 62, left: 40 };
const NARROW = 560;
const TIP_WIDTH = 188;

/**
 * Cumulative elevation across 2027. D3 supplies the scales and path
 * generators; React renders the SVG, so there is one owner of the DOM.
 * The x axis is the day of the year on a linear scale rather than a Date-based
 * time scale: the app keeps every date as a local 'YYYY-MM-DD' string.
 */
export function ElevationProfile() {
  const { data, today } = useStore();
  const profile = useMemo(() => buildProfile(data, today), [data, today]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  const [active, setActive] = useState<number | null>(null);
  const tipId = useId();

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(300, Math.round(el.clientWidth)));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const narrow = width < NARROW;
  const height = narrow ? 260 : 330;
  const right = narrow ? 14 : MARGIN.right;
  const x0 = MARGIN.left;
  const x1 = width - right;
  const yBase = height - MARGIN.bottom;

  const x = useMemo(() => scaleLinear().domain([0, 364]).range([x0, x1]), [x0, x1]);
  const y = useMemo(
    () => scaleLinear().domain([0, Math.max(10, profile.totalPlanned)]).nice(4).range([yBase, MARGIN.top]),
    [profile.totalPlanned, yBase],
  );

  const paths = useMemo(() => {
    const px = (d: Step) => x(dayOfYear(d.date));
    const py = (d: Step) => y(d.value);
    const plannedSteps: Step[] = [...profile.planned];
    if (plannedSteps[plannedSteps.length - 1]?.date !== YEAR_END) plannedSteps.push({ date: YEAR_END, value: profile.totalPlanned });
    return {
      planned: line<Step>().x(px).y(py).curve(curveStepAfter)(plannedSteps) ?? '',
      earnedLine: line<Step>().x(px).y(py).curve(curveStepAfter)(profile.earned) ?? '',
      earnedArea: area<Step>().x(px).y0(yBase).y1(py).curve(curveStepAfter)(profile.earned) ?? '',
    };
  }, [profile, x, y, yBase]);

  const months = MONTH_NAMES.map((name, i) => {
    const start = x(dayOfYear(toYMD(YEAR, i + 1, 1)));
    const end = i === 11 ? x1 : x(dayOfYear(toYMD(YEAR, i + 2, 1)));
    return { name, start, mid: (start + end) / 2 };
  });
  const yTicks = y.ticks(4);
  const todayX = isIn2027(today) ? x(dayOfYear(today)) : null;
  const earnedEnd = profile.earnedThrough !== null ? { x: x(dayOfYear(profile.earnedThrough)), y: y(profile.totalEarned) } : null;
  const plannedLabelY = y(profile.totalPlanned);
  const earnedLabelY = earnedEnd && Math.abs(earnedEnd.y - plannedLabelY) < 30 && earnedEnd.x > x1 - 40 ? plannedLabelY + 30 : earnedEnd?.y ?? 0;

  const week = active !== null ? profile.weeks[active] : undefined;
  const weekX = week ? x(dayOfYear(week.end)) : 0;
  const weekMarkers = week ? profile.markers.filter((m) => m.date >= (week.week === 1 ? YEAR_START : week.start) && m.date <= week.end) : [];

  const weekAt = (clientX: number, box: DOMRect): number => {
    const day = Math.round(x.invert(((clientX - box.left) / box.width) * width));
    const index = profile.weeks.findIndex((w) => day <= dayOfYear(w.end));
    return index === -1 ? profile.weeks.length - 1 : index;
  };
  const onPointer = (event: PointerEvent<SVGRectElement>) => {
    const svg = event.currentTarget.ownerSVGElement;
    if (svg) setActive(weekAt(event.clientX, svg.getBoundingClientRect()));
  };
  const startWeek = (week2027Of(today) ?? 1) - 1;
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = active ?? startWeek;
    const moves: Record<string, number> = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: 51, PageUp: current - 4, PageDown: current + 4 };
    if (event.key === 'Escape' && active !== null) {
      setActive(null);
      return;
    }
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.max(0, Math.min(51, active === null && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') ? current : next)));
  };

  // Same comparison as the chart's summary: earned against the plan as of that day (today, for the week in progress).
  const gap = week?.gap ?? null;
  const inProgress = week !== undefined && week.asOf !== null && week.asOf < week.end;

  return (
    <div className="profile">
      <div
        ref={wrapRef}
        className="profile-chart"
        role="group"
        tabIndex={0}
        aria-label="Elevation profile chart. Use the left and right arrow keys to read it week by week."
        aria-describedby={tipId}
        onKeyDown={onKey}
        onFocus={() => setActive((a) => a ?? startWeek)}
        onBlur={() => setActive(null)}
      >
        <p className="axis-title" aria-hidden="true">Elevation (points, running total)</p>
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={describeProfile(profile)}>
          <defs>
            <linearGradient id={`${tipId}-fill`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f0803c" stopOpacity="0.42" />
              <stop offset="1" stopColor="#f0803c" stopOpacity="0.04" />
            </linearGradient>
          </defs>

          {/* The stretches between camps, as faint alternating bands of height. */}
          {profile.totalPlanned > 0 && CAMPS.slice(0, 4).map((camp, index) => {
            const top = y(CAMPS[index + 1]!.at * profile.totalPlanned);
            const bottom = y(camp.at * profile.totalPlanned);
            return index % 2 === 1 ? <rect key={camp.index} className="camp-band" x={x0} y={top} width={Math.max(0, x1 - x0)} height={Math.max(0, bottom - top)} /> : null;
          })}

          {yTicks.map((tick) => (
            <g key={tick}>
              <line className="grid" x1={x0} x2={x1} y1={y(tick)} y2={y(tick)} />
              <text className="axis-label" x={x0 - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle">{tick}</text>
            </g>
          ))}
          {months.map((m, i) => (
            <g key={m.name}>
              <line className="grid grid-month" x1={m.start} x2={m.start} y1={yBase} y2={yBase + 6} />
              <text className="axis-label" x={m.mid} y={yBase + 20} textAnchor="middle">{narrow ? m.name.slice(0, 1) : m.name.slice(0, 3)}</text>
              {i === 11 && <line className="grid grid-month" x1={x1} x2={x1} y1={yBase} y2={yBase + 6} />}
            </g>
          ))}
          <line className="axis" x1={x0} x2={x1} y1={yBase} y2={yBase} />

          {/* The camps, as heights to pass on the way up. */}
          {!narrow && profile.totalPlanned > 0 && CAMPS.slice(1, 4).map((camp) => {
            const cy = y(camp.at * profile.totalPlanned);
            return (
              <g key={camp.index}>
                <line className="camp-line" x1={x0} x2={x1} y1={cy} y2={cy} />
                <text className="camp-label" x={x1 + 8} y={cy} dominantBaseline="middle">{camp.name}</text>
              </g>
            );
          })}

          <path className="earned-area" d={paths.earnedArea} fill={`url(#${tipId}-fill)`} />
          <path className="planned-line" d={paths.planned} />
          <path className="earned-line" d={paths.earnedLine} />

          {todayX !== null && (
            <g>
              <line className="today-rule" x1={todayX} x2={todayX} y1={MARGIN.top - 4} y2={yBase} />
              <text className="today-label" x={todayX} y={MARGIN.top - 8} textAnchor={todayX > x1 - 30 ? 'end' : todayX < x0 + 30 ? 'start' : 'middle'}>Today</text>
            </g>
          )}

          {/* Direct labels at the end of each line. */}
          {!narrow && (
            <text className="series-label" x={x1 + 8} y={plannedLabelY} dominantBaseline="middle">Planned {profile.totalPlanned}</text>
          )}
          {earnedEnd && (
            <g>
              <circle className="earned-dot" cx={earnedEnd.x} cy={earnedEnd.y} r={4.5} />
              {!narrow && earnedEnd.x <= x1 - 40 && (
                <text className="series-label series-earned" x={earnedEnd.x - 9} y={earnedEnd.y - 10} textAnchor={earnedEnd.x < x0 + 90 ? 'start' : 'end'}>Earned {profile.totalEarned}</text>
              )}
              {!narrow && earnedEnd.x > x1 - 40 && (
                <text className="series-label series-earned" x={x1 + 8} y={earnedLabelY} dominantBaseline="middle">Earned {profile.totalEarned}</text>
              )}
            </g>
          )}

          {/* Races (flags) and goal deadlines (diamonds) along the year. */}
          {profile.markers.map((m, i) => {
            const mx = x(dayOfYear(m.date));
            // Races sit on one row and deadlines on the next, so a race and a deadline on the same day both show.
            const my = m.kind === 'race' ? yBase + 36 : yBase + 52;
            return m.kind === 'race' ? (
              <g key={i} className={m.done ? 'marker marker-race is-done' : 'marker marker-race'}>
                <line x1={mx} x2={mx} y1={my + 6} y2={my - 8} />
                <polygon points={`${mx},${my - 8} ${mx + 9},${my - 4.5} ${mx},${my - 1}`} />
              </g>
            ) : (
              <rect key={i} className={m.done ? 'marker marker-deadline is-done' : 'marker marker-deadline'} x={mx - 4} y={my - 5} width={8} height={8} transform={`rotate(45 ${mx} ${my - 1})`} />
            );
          })}

          {week && (
            <g className="crosshair" aria-hidden="true">
              <line x1={weekX} x2={weekX} y1={MARGIN.top} y2={yBase} />
              <circle className="dot-planned" cx={weekX} cy={y(week.planned)} r={4} />
              {week.earned !== null && <circle className="dot-earned" cx={weekX} cy={y(week.earned)} r={4.5} />}
            </g>
          )}
          <rect
            className="hit" x={x0} y={MARGIN.top} width={Math.max(0, x1 - x0)} height={Math.max(0, yBase - MARGIN.top + 58)}
            onPointerMove={onPointer} onPointerDown={onPointer} onPointerLeave={(e) => { if (e.pointerType !== 'touch') setActive(null); }}
          />
        </svg>

        <div
          id={tipId}
          className={week ? 'profile-tip is-shown' : 'profile-tip'}
          role="status"
          aria-live="polite"
          style={week ? { left: `${Math.max(0, weekX > width / 2 ? weekX - TIP_WIDTH - 14 : Math.min(weekX + 14, width - TIP_WIDTH))}px`, width: `${TIP_WIDTH}px` } : undefined}
        >
          {week && (
            <>
              <p className="tip-title">Week {week.week} · {formatShort(week.start)} to {formatShort(week.end)}</p>
              <p>
                <span className="key key-planned" aria-hidden="true" /> {inProgress ? 'Planned by today' : 'Planned by then'}:{' '}
                <strong>{inProgress ? week.plannedAsOf : week.planned}</strong>
              </p>
              <p>
                <span className="key key-earned" aria-hidden="true" /> Earned:{' '}
                <strong>{week.earned === null ? 'not yet' : week.earned}</strong>
                {gap !== null && gap !== 0 && <span className="muted"> ({Math.abs(gap)} {gap > 0 ? 'ahead' : 'behind'})</span>}
              </p>
              {weekMarkers.map((m, i) => (
                <p key={i} className="tip-marker">{m.kind === 'race' ? `${m.priority ?? ''} race` : 'Goal deadline'}: {m.title}{m.done ? ' (done)' : ''}</p>
              ))}
            </>
          )}
        </div>
      </div>

      <ul className="legend profile-legend" aria-label="Key">
        <li><span className="key key-planned" /> Planned (dashed line)</li>
        <li><span className="key key-earned" /> Earned (solid, filled)</li>
        <li><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><line x1="3" y1="13" x2="3" y2="1" stroke="#0b1730" strokeWidth="1.5" /><polygon points="3,1 12,4.5 3,8" fill="#f0803c" /></svg> Race</li>
        <li><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" transform="rotate(45 7 7)" fill="none" stroke="#0b1730" strokeWidth="1.5" /></svg> Goal deadline</li>
        <li className="muted">Filled marker = done</li>
      </ul>

      <details className="why profile-table">
        <summary>Show the numbers as a table</summary>
        <div className="table-scroll">
          <table>
            <caption className="visually-hidden">Elevation points planned and earned by the end of each month of 2027</caption>
            <thead>
              <tr><th scope="col">By the end of</th><th scope="col">Planned</th><th scope="col">Earned</th></tr>
            </thead>
            <tbody>
              {profile.months.map((m) => (
                <tr key={m.month}>
                  <th scope="row">{m.name}</th>
                  <td>{m.planned}</td>
                  <td>{m.earned === null ? <span className="muted">not yet</span> : m.earned}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
