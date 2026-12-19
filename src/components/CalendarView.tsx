import { useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { FRESH_START_LABELS, buildDayIndex, freshStartReasons } from '../lib/calendar';
import type { DayItem, FreshStart } from '../lib/calendar';
import {
  MONTH_NAMES, WEEKDAY_NAMES, YEAR, YEAR_END, YEAR_START, addDays, formatLong, isIn2027, monthGrid, parseYMD,
  week2027Of, weekdayIndex,
} from '../lib/dates';
import { newId } from '../lib/ids';
import { prefersReducedMotion } from '../lib/motion';
import { freshStartPrinciples } from '../lib/principles';
import { useStore } from '../state/store';
import { useUi } from '../state/ui';
import type { YMD } from '../types';
import { IconFlag, IconPlus, IconTarget } from './Icons';
import { Modal } from './Modal';
import { PrinciplePanel } from './PrinciplePanel';
import { STATUS_LABEL } from './RaceForm';

const GRIDS = MONTH_NAMES.map((name, i) => ({ name, month: i + 1, weeks: monthGrid(YEAR, i + 1) }));

/** Tooltip for a fresh-start date: the reason, then the idea behind it from the research file. */
function freshStartTitle(reasons: FreshStart[]): string {
  const why = reasons.map((r) => FRESH_START_LABELS[r]).join(' · ');
  const ideas = freshStartPrinciples().map((p) => `${p.name}: ${p.appUse}`);
  return ideas.length > 0 ? `Fresh-start date (${why}). ${ideas.join(' ')}` : `Fresh-start date (${why}).`;
}

function describe(items: DayItem[]): string {
  const count = (kind: DayItem['kind']) => items.filter((i) => i.kind === kind).length;
  const parts: string[] = [];
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (count('race')) parts.push(plural(count('race'), 'race', 'races'));
  if (count('deadline')) parts.push(plural(count('deadline'), 'goal deadline', 'goal deadlines'));
  if (count('milestone')) parts.push(plural(count('milestone'), 'milestone', 'milestones'));
  if (count('checkin')) parts.push('check-in done');
  return parts.join(', ');
}

function Markers({ items }: { items: DayItem[] }) {
  if (items.length === 0) return null;
  const shown = items.slice(0, 4);
  return (
    <span className="markers" aria-hidden="true">
      {shown.map((item, i) => {
        switch (item.kind) {
          case 'race':
            return <span key={i} className={`mk mk-race mk-race-${item.priority}`} />;
          case 'deadline':
            return <span key={i} className={item.achieved ? 'mk mk-deadline is-done' : 'mk mk-deadline'} />;
          case 'milestone':
            return <span key={i} className={item.done ? 'mk mk-milestone is-done' : 'mk mk-milestone'} />;
          case 'checkin':
            return <span key={i} className="mk mk-checkin" />;
        }
      })}
      {items.length > shown.length && <span className="mk-more">+</span>}
    </span>
  );
}

export function CalendarView() {
  const { data, today } = useStore();
  const { open } = useUi();
  const index = useMemo(() => buildDayIndex(data), [data]);
  const birthday = data.settings.birthday;
  // One day is in the tab order; the arrow keys move between days (roving tabindex).
  const [focusDate, setFocusDate] = useState<YMD>(() => (isIn2027(today) ? today : YEAR_START));

  const todayMonth = isIn2027(today) ? (parseYMD(today)?.month ?? null) : null;

  const showMonth = (month: number) => {
    document.getElementById(`month-${month}`)?.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
  };

  // Where the months stack into a long column, open on the current month instead of January.
  useEffect(() => {
    if (todayMonth === null) return;
    if (window.matchMedia?.('(max-width: 1080px)').matches !== true) return;
    showMonth(todayMonth);
    // Only on arrival: later date changes must not move the page under the reader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const goToToday = () => {
    if (todayMonth === null) return;
    showMonth(todayMonth);
    setFocusDate(today);
    document.getElementById(`day-${today}`)?.focus({ preventScroll: true });
  };

  const onDayKey = (event: KeyboardEvent<HTMLButtonElement>, date: YMD) => {
    const moves: Record<string, number> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7,
      Home: -weekdayIndex(date), End: 6 - weekdayIndex(date), PageUp: -28, PageDown: 28,
    };
    const move = moves[event.key];
    if (move === undefined) return;
    event.preventDefault();
    let target = addDays(date, move);
    if (target < YEAR_START) target = YEAR_START;
    if (target > YEAR_END) target = YEAR_END;
    setFocusDate(target);
    document.getElementById(`day-${target}`)?.focus();
  };

  return (
    <section aria-labelledby="cal-h">
      <div className="view-head">
        <div>
          <h2 id="cal-h">2027</h2>
          <p className="muted">All twelve months of 2027. Pick any day to see what is on it or to add something. With a keyboard, the arrow keys move between days.</p>
        </div>
      </div>

      <ul className="legend" aria-label="Key">
        <li><span className="mk mk-race mk-race-A" /> A race</li>
        <li><span className="mk mk-race mk-race-B" /> B race</li>
        <li><span className="mk mk-race mk-race-C" /> C race</li>
        <li><span className="mk mk-deadline" /> Goal deadline</li>
        <li><span className="mk mk-milestone" /> Milestone</li>
        <li><span className="mk mk-milestone is-done" /> Done</li>
        <li><span className="mk mk-checkin" /> Check-in</li>
        <li><span className="legend-fresh" /> Fresh-start date</li>
        <li><span className="legend-today" /> Today</li>
      </ul>
      {todayMonth !== null && (
        <div>
          <button type="button" className="button" onClick={goToToday}>Go to today</button>
        </div>
      )}

      <div className="year">
        {GRIDS.map(({ name, month, weeks }) => (
          <section key={month} id={`month-${month}`} className="month" aria-label={`${name} ${YEAR}`}>
            <h3>{name}</h3>
            <div className="month-grid">
              <div className="week week-head" aria-hidden="true">
                {WEEKDAY_NAMES.map((d) => (
                  <span key={d}>{d.slice(0, 1)}</span>
                ))}
              </div>
              {weeks.map((week, w) => (
                <div className="week" key={w}>
                  {week.map((date, d) => {
                    if (date === null) return <span key={d} className="day day-blank" />;
                    const items = index.get(date) ?? [];
                    const fresh = freshStartReasons(date, birthday);
                    const isToday = date === today;
                    const label = [formatLong(date), isToday ? 'today' : '', describe(items), fresh.length ? 'fresh-start date' : '']
                      .filter(Boolean)
                      .join(', ');
                    const classes = ['day'];
                    if (isToday) classes.push('is-today');
                    if (date < today) classes.push('is-past');
                    if (fresh.length) classes.push('is-fresh');
                    if (items.length) classes.push('has-items');
                    if (d >= 5) classes.push('is-weekend');
                    return (
                      <span key={d}>
                        <button
                          type="button"
                          id={`day-${date}`}
                          tabIndex={date === focusDate ? 0 : -1}
                          onKeyDown={(e) => onDayKey(e, date)}
                          onFocus={() => setFocusDate(date)}
                          className={classes.join(' ')}
                          aria-label={label}
                          title={fresh.length ? freshStartTitle(fresh) : undefined}
                          onClick={() => open({ kind: 'day', date })}
                        >
                          <span className="day-number">{parseYMD(date)?.day}</span>
                          <Markers items={items} />
                        </button>
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>

      <PrinciplePanel step="calendar" label="The ideas behind the calendar" />
    </section>
  );
}

export function DayPanel({ date, onClose }: { date: YMD; onClose: () => void }) {
  const { data, dispatch, today } = useStore();
  const { open } = useUi();
  const items = useMemo(() => buildDayIndex(data).get(date) ?? [], [data, date]);
  const fresh = freshStartReasons(date, data.settings.birthday);
  const goals = data.goals.filter((g) => !g.archived && !g.achieved);
  const [adding, setAdding] = useState(false);
  const [goalId, setGoalId] = useState(goals[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const week = week2027Of(date);
  const freshIdeas = freshStartPrinciples();
  const anyGoals = data.goals.length > 0;

  const addMilestone = () => {
    const text = title.trim();
    if (text === '' || !goals.some((g) => g.id === goalId)) return;
    dispatch({ type: 'milestone/add', goalId, milestone: { id: newId(), title: text, date, done: false, doneAt: null } });
    setTitle('');
    setAdding(false);
  };

  return (
    <Modal
      title={formatLong(date)}
      eyebrow={[date === today ? 'Today' : '', week !== null ? `Week ${week}` : ''].filter(Boolean).join(' · ') || undefined}
      size="medium"
      onClose={onClose}
    >
      <div className="stack">
        {fresh.length > 0 && (
          <div className="callout callout-fresh">
            <p><strong>Fresh-start date:</strong> {fresh.map((r) => FRESH_START_LABELS[r]).join(' · ')}. A natural day to start or restart a goal.</p>
            {freshIdeas.map((p) => (
              <p key={p.id} className="small">{p.name}: {p.appUse}</p>
            ))}
          </div>
        )}

        {items.length === 0 ? (
          <p className="muted">Nothing on this day yet.</p>
        ) : (
          <ul className="day-items">
            {items.map((item) => {
              switch (item.kind) {
                case 'race':
                  return (
                    <li key={`r-${item.id}`}>
                      <span className={`mk mk-race mk-race-${item.priority}`} aria-hidden="true" />
                      <span>
                        <button type="button" className="link-button" onClick={() => open({ kind: 'race-form', id: item.id })}>{item.title}</button>
                        <span className="muted"> · {item.priority} race · {STATUS_LABEL[item.status]}</span>
                      </span>
                    </li>
                  );
                case 'deadline':
                  return (
                    <li key={`d-${item.goalId}`}>
                      <span className={item.achieved ? 'mk mk-deadline is-done' : 'mk mk-deadline'} aria-hidden="true" />
                      <span>
                        <button type="button" className="link-button" onClick={() => open({ kind: 'goal-detail', id: item.goalId })}>{item.title}</button>
                        <span className="muted"> · goal deadline{item.achieved ? ' · achieved' : ''}</span>
                      </span>
                    </li>
                  );
                case 'milestone':
                  return (
                    <li key={`m-${item.id}`}>
                      <input
                        type="checkbox" className="check" checked={item.done}
                        aria-label={`Done: ${item.title || 'untitled milestone'}`}
                        onChange={(e) => dispatch({ type: 'milestone/setDone', goalId: item.goalId, id: item.id, done: e.target.checked, today })}
                      />
                      <span>
                        {item.title || 'Untitled milestone'}
                        <span className="muted"> · milestone for </span>
                        <button type="button" className="link-button" onClick={() => open({ kind: 'goal-detail', id: item.goalId })}>{item.goalTitle}</button>
                      </span>
                    </li>
                  );
                case 'checkin':
                  return (
                    <li key={`c-${item.week}`}>
                      <span className="mk mk-checkin" aria-hidden="true" />
                      <span>Weekly check-in for week {item.week} completed</span>
                    </li>
                  );
              }
            })}
          </ul>
        )}

        <div className="quick-add">
          <h3>Add to this day</h3>
          <div className="button-row">
            <button type="button" className="button" onClick={() => open({ kind: 'race-form', date })}>
              <IconFlag /> Race
            </button>
            <button type="button" className="button" onClick={() => setAdding((a) => !a)} aria-expanded={adding} disabled={goals.length === 0}>
              <IconPlus /> Milestone
            </button>
            <button type="button" className="button" onClick={() => open({ kind: 'goal-wizard', deadline: date })}>
              <IconTarget /> Goal due this day
            </button>
          </div>
          {goals.length === 0 && (
            <p className="help">
              {anyGoals
                ? 'Milestones belong to an active goal, and every goal you have is achieved or archived. Set a new goal, or restore one, to add a milestone.'
                : 'Milestones belong to a goal. Set a goal first.'}
            </p>
          )}
          {adding && goals.length > 0 && (
            <form
              className="stack quick-form"
              onSubmit={(e) => {
                e.preventDefault();
                addMilestone();
              }}
            >
              <div className="field">
                <label htmlFor="dp-goal">For which goal?</label>
                <select id="dp-goal" value={goalId} onChange={(e) => setGoalId(e.target.value)}>
                  {goals.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="dp-title">Milestone</label>
                <input id="dp-title" type="text" value={title} autoFocus maxLength={200} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <p className="help">Is this date realistic? Think about how long something similar actually took you, and leave some buffer.</p>
              <div className="button-row">
                <button type="submit" className="button button-primary" disabled={title.trim() === ''}>Add milestone</button>
                <button type="button" className="button" onClick={() => setAdding(false)}>Cancel</button>
              </div>
            </form>
          )}
        </div>
      </div>
    </Modal>
  );
}
