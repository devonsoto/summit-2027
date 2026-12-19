import { arc } from 'd3-shape';

const TAU = Math.PI * 2;

/** A small ring showing "done of total" (a D3 arc), with the count in the middle. */
export function ProgressRing({ done, total, label, size = 52 }: { done: number; total: number; label: string; size?: number }) {
  const radius = size / 2;
  const share = total > 0 ? Math.min(1, done / total) : 0;
  const ring = arc<null>().innerRadius(radius - 6).outerRadius(radius - 1).startAngle(0);
  const track = ring.endAngle(TAU)(null) ?? '';
  const filled = share > 0 ? ring.endAngle(TAU * share).cornerRadius(share < 1 ? 2.5 : 0)(null) ?? '' : '';
  return (
    <svg className="ring" width={size} height={size} viewBox={`${-radius} ${-radius} ${size} ${size}`} role="img" aria-label={label}>
      <path className={total > 0 ? 'ring-track' : 'ring-track is-empty'} d={track} />
      {filled && <path className={share >= 1 ? 'ring-fill is-full' : 'ring-fill'} d={filled} />}
      <text className="ring-text" textAnchor="middle" dominantBaseline="central" aria-hidden="true">
        {total > 0 ? `${done}/${total}` : '–'}
      </text>
    </svg>
  );
}
