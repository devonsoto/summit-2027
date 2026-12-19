import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { checkInWindow, goalsWithoutProgress, longestStreak } from '../lib/checkins';
import { WEEKS_IN_2027, formatShort, weekEnd2027, weekStart2027 } from '../lib/dates';
import { POINTS, validCheckInWeeks } from '../lib/points';
import { useStore } from '../state/store';
import { useUi } from '../state/ui';
import { IconCheck, IconChevronLeft, IconChevronRight } from './Icons';
import { ConfirmDialog } from './Modal';
import { PrinciplePanel } from './PrinciplePanel';

const QUESTIONS = [
  { key: 'forward', label: 'What moved forward this week?' },
  { key: 'blockers', label: 'What got in the way?', help: 'A missed day or session is normal. Note it and move on.' },
  { key: 'control', label: 'What is in my control next week?' },
  { key: 'nextAction', label: 'One next action' },
] as const;
type Key = (typeof QUESTIONS)[number]['key'];
type Answers = Record<Key, string>;
const NARROW = '(max-width: 520px)';
const BLANK: Answers = { forward: '', blockers: '', control: '', nextAction: '' };

export function CheckInView() {
  const { data, dispatch, today, streak } = useStore();
  const { open } = useUi();
  const { currentWeek, openThrough } = checkInWindow(today);
  const doneWeeks = validCheckInWeeks(data);
  const [week, setWeek] = useState(() => currentWeek ?? Math.max(1, openThrough));
  const saved = data.checkIns.find((c) => c.week === week);
  const [answers, setAnswers] = useState<Answers>(BLANK);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Load the saved answers whenever a different week is chosen or the stored check-in changes.
  const savedKey = saved ? JSON.stringify(saved) : '';
  useEffect(() => {
    const stored = data.checkIns.find((c) => c.week === week);
    setAnswers(stored ? { forward: stored.forward, blockers: stored.blockers, control: stored.control, nextAction: stored.nextAction } : BLANK);
    // `savedKey` stands in for the stored check-in itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [week, savedKey]);

  // On a phone the 52-week grid would push the form off the first screen, so it folds away.
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(NARROW).matches === true);
  useEffect(() => {
    const query = window.matchMedia?.(NARROW);
    if (!query) return;
    const onChange = () => setNarrow(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const isOpen = week <= openThrough;
  const empty = QUESTIONS.every((q) => answers[q.key].trim() === '');
  // A goal is only flagged for a week in which one of its milestones fell due and is still open.
  const weekFrom = weekStart2027(week);
  const weekTo = weekEnd2027(week);
  const stalled = new Set(
    goalsWithoutProgress(data.goals, week)
      .filter((g) => g.milestones.some((m) => !m.done && m.date !== '' && m.date >= weekFrom && m.date <= weekTo))
      .map((g) => g.id),
  );
  const active = data.goals.filter((g) => !g.archived && !g.achieved);
  const changed = saved
    ? QUESTIONS.some((q) => answers[q.key].trim() !== saved[q.key])
    : !empty;

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!isOpen || empty) return;
    dispatch({
      type: 'checkin/save',
      checkIn: {
        week,
        forward: answers.forward.trim(),
        blockers: answers.blockers.trim(),
        control: answers.control.trim(),
        nextAction: answers.nextAction.trim(),
        completedAt: saved?.completedAt ?? today,
      },
    });
  };

  const weekStrip = (
    <div className="week-strip" role="group" aria-label="Weeks of 2027">
      {Array.from({ length: WEEKS_IN_2027 }, (_, i) => i + 1).map((w) => {
        const classes = ['week-cell'];
        if (doneWeeks.has(w)) classes.push('is-done');
        if (w === currentWeek) classes.push('is-current');
        if (w > openThrough) classes.push('is-future');
        return (
          <button
            key={w} type="button" className={classes.join(' ')} aria-pressed={w === week}
            aria-label={`Week ${w}, ${formatShort(weekStart2027(w))} to ${formatShort(weekEnd2027(w))}${doneWeeks.has(w) ? ', checked in' : ''}${w === currentWeek ? ', this week' : ''}${w > openThrough ? ', not started yet' : ''}`}
            onClick={() => setWeek(w)}
          >
            {w}
          </button>
        );
      })}
    </div>
  );

  return (
    <section aria-labelledby="ci-h">
      <div className="view-head">
        <div>
          <h2 id="ci-h">Weekly check-in</h2>
          <p className="muted">Four questions, once a week. Each check-in is worth {POINTS.checkIn} point of elevation.</p>
        </div>
        <dl className="mini-stats">
          <div><dt>Streak</dt><dd>{streak}</dd></div>
          <div><dt>Longest</dt><dd>{longestStreak(doneWeeks)}</dd></div>
          <div><dt>Done</dt><dd>{doneWeeks.size}/{WEEKS_IN_2027}</dd></div>
        </dl>
      </div>

      {openThrough === 0 && (
        <p className="callout">
          Check-ins open on {formatShort(weekStart2027(1))} 2027, the first Monday of the year’s first full week. Until then you can read the questions and plan the year.
        </p>
      )}

      {narrow ? (
        <details className="weeks-all">
          <summary>All {WEEKS_IN_2027} weeks</summary>
          {weekStrip}
        </details>
      ) : weekStrip}

      <div className="checkin-layout">
        <form className="card stack" onSubmit={onSubmit}>
          <div className="week-nav">
            <button type="button" className="icon-button" aria-label="Previous week" disabled={week <= 1} onClick={() => setWeek((w) => Math.max(1, w - 1))}>
              <IconChevronLeft />
            </button>
            <div>
              <h3>Week {week}{week === currentWeek ? ' · this week' : ''}</h3>
              <p className="muted">{formatShort(weekStart2027(week))} to {formatShort(weekEnd2027(week))}</p>
            </div>
            <button type="button" className="icon-button" aria-label="Next week" disabled={week >= WEEKS_IN_2027} onClick={() => setWeek((w) => Math.min(WEEKS_IN_2027, w + 1))}>
              <IconChevronRight />
            </button>
          </div>

          {!isOpen && <p className="callout">This week has not started yet. You can check in from {formatShort(weekStart2027(week))}.</p>}

          {QUESTIONS.map((q) => (
            <div className="field" key={q.key}>
              <label htmlFor={`ci-${q.key}`}>{q.label}</label>
              {'help' in q && <p className="help">{q.help}</p>}
              <textarea
                id={`ci-${q.key}`} rows={q.key === 'nextAction' ? 2 : 3} value={answers[q.key]} disabled={!isOpen}
                onChange={(e) => setAnswers((a) => ({ ...a, [q.key]: e.target.value }))}
              />
            </div>
          ))}

          {isOpen && empty && !saved && <p className="help">Answer at least one question to check in.</p>}
          <div className="form-actions">
            {saved && (
              <button type="button" className="button button-danger-quiet" onClick={() => setConfirmRemove(true)}>Remove this check-in</button>
            )}
            <span className="spacer" />
            <span className="muted small" role="status">
              {saved && !changed ? `Saved. Checked in on ${formatShort(saved.completedAt)}.` : ''}
            </span>
            <button type="submit" className="button button-primary" disabled={!isOpen || empty || (saved !== undefined && !changed)}>
              <IconCheck /> {saved ? 'Update check-in' : `Check in (+${POINTS.checkIn})`}
            </button>
          </div>
        </form>

        <aside className="stack">
          <div className="card">
            <h3>Where each goal stands</h3>
            {active.length === 0 ? (
              <p className="muted">No active goals yet.</p>
            ) : (
              <>
                <p className="muted small">
                  {stalled.size === 0
                    ? `No milestone that fell due between ${formatShort(weekFrom)} and ${formatShort(weekTo)} is still open.`
                    : `${stalled.size} of ${active.length} had a milestone due between ${formatShort(weekFrom)} and ${formatShort(weekTo)} and nothing ticked off that week.`}
                </p>
                <ul className="plain-list standing">
                  {active.map((g) => {
                    const doneCount = g.milestones.filter((m) => m.done).length;
                    const next = g.milestones.filter((m) => !m.done).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))[0];
                    return (
                      <li key={g.id}>
                        <button type="button" className="link-button" onClick={() => open({ kind: 'goal-detail', id: g.id })}>{g.title}</button>
                        {stalled.has(g.id)
                          ? <span className="tag tag-flag">No progress this week</span>
                          : next?.date ? <span className="tag">Next due {formatShort(next.date)}</span> : null}
                        <span className="muted small">
                          {doneCount}/{g.milestones.length} milestones
                          {next ? ` · next: ${next.title || 'untitled milestone'}${next.date && stalled.has(g.id) ? ` (${formatShort(next.date)})` : ''}` : ' · no open milestone'}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
          <PrinciplePanel step="review" label="Why a weekly review" />
        </aside>
      </div>

      {confirmRemove && saved && (
        <ConfirmDialog
          title={`Remove the check-in for week ${week}?`}
          confirmLabel="Remove check-in"
          danger
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => {
            setConfirmRemove(false);
            dispatch({ type: 'checkin/delete', week });
          }}
        >
          <p>Your answers for this week will be deleted and its point of elevation removed.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
