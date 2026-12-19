import { useEffect, useState } from 'react';
import { YEAR_END, YEAR_START, formatShort, isIn2027, relativeDays } from '../lib/dates';
import { CONFIDENCE_FLOOR, planGaps } from '../lib/goals';
import { newId } from '../lib/ids';
import { POINTS } from '../lib/points';
import { useStore } from '../state/store';
import { useUi } from '../state/ui';
import { CATEGORIES } from '../types';
import type { Category, Goal, GoalType, Motive } from '../types';
import { IconArchive, IconCheck, IconPlus, IconTrash, IconUndo } from './Icons';
import { ConfirmDialog, Modal } from './Modal';

export function GoalDetail({ goalId, onClose }: { goalId: string; onClose: () => void }) {
  const { data, dispatch, today } = useStore();
  const { open } = useUi();
  const goal = data.goals.find((g) => g.id === goalId);
  const [title, setTitle] = useState(goal?.title ?? '');
  const [deadline, setDeadline] = useState(goal?.deadline ?? '');
  const [newMilestone, setNewMilestone] = useState({ title: '', date: '' });
  const [confirmDelete, setConfirmDelete] = useState(false);

  // If the goal disappears (deleted here or in another tab), close the dialog.
  useEffect(() => {
    if (!goal) onClose();
  }, [goal, onClose]);
  if (!goal) return null;

  const update = (patch: Partial<Pick<Goal, 'title' | 'target' | 'deadline' | 'category' | 'why' | 'motive' | 'goalType' | 'control' | 'notControl' | 'bestOutcome' | 'obstacle' | 'ifThens' | 'confidence' | 'archived'>>) =>
    dispatch({ type: 'goal/update', id: goal.id, patch });
  const id = (name: string) => `gd-${name}`;
  const done = goal.milestones.filter((m) => m.done).length;
  const gaps = goal.achieved ? [] : planGaps(goal);
  const races = data.races.filter((r) => r.goalId === goal.id);
  const titleInvalid = title.trim() === '';
  const deadlineInvalid = !isIn2027(deadline);

  const addMilestone = () => {
    const text = newMilestone.title.trim();
    if (text === '') return;
    dispatch({
      type: 'milestone/add',
      goalId: goal.id,
      milestone: { id: newId(), title: text, date: isIn2027(newMilestone.date) ? newMilestone.date : '', done: false, doneAt: null },
    });
    setNewMilestone({ title: '', date: '' });
  };

  // Kept in the order they were added so a row does not jump while its date is being edited.
  const sorted = goal.milestones;

  return (
    <Modal
      title={goal.title}
      eyebrow={`${goal.category} · due ${formatShort(goal.deadline)} (${relativeDays(today, goal.deadline)})`}
      size="large"
      onClose={onClose}
    >
      <div className="detail">
        <section className={goal.achieved ? 'achieve achieve-done' : 'achieve'}>
          {goal.achieved ? (
            <>
              <p><strong>Achieved</strong>{goal.achievedAt ? ` on ${formatShort(goal.achievedAt)}` : ''}. +{POINTS.goal} elevation.</p>
              <button type="button" className="button" onClick={() => dispatch({ type: 'goal/setAchieved', id: goal.id, achieved: false, today })}>
                <IconUndo /> Not achieved yet
              </button>
            </>
          ) : (
            <>
              <p>Done with this one? Marking it achieved adds {POINTS.goal} points of elevation and earns a run down the mountain.</p>
              <button
                type="button" className="button button-primary"
                onClick={() => {
                  dispatch({ type: 'goal/setAchieved', id: goal.id, achieved: true, today });
                  onClose();
                }}
              >
                <IconCheck /> Mark achieved
              </button>
            </>
          )}
        </section>

        {gaps.length > 0 && (
          <section className="callout" aria-labelledby={id('gaps-h')}>
            <h3 id={id('gaps-h')} className="callout-title">Make this goal sturdier</h3>
            <ul className="bullet-list">
              {gaps.map((gap) => <li key={gap.step + gap.message}>{gap.message}</li>)}
            </ul>
          </section>
        )}

        <section aria-labelledby={id('ms-h')}>
          <h3 id={id('ms-h')}>Milestones <span className="muted">{done} of {goal.milestones.length} done</span></h3>
          {sorted.length === 0 && <p className="muted">No milestones yet. Add the first small step below.</p>}
          <ul className="rows">
            {sorted.map((m) => (
              <li key={m.id} className={m.done ? 'milestone-edit is-done' : 'milestone-edit'}>
                <input
                  type="checkbox" className="check" checked={m.done} aria-label={`Done: ${m.title || 'untitled milestone'}`}
                  onChange={(e) => dispatch({ type: 'milestone/setDone', goalId: goal.id, id: m.id, done: e.target.checked, today })}
                />
                <input
                  type="text" value={m.title} aria-label="Milestone title" placeholder="Untitled milestone"
                  onChange={(e) => dispatch({ type: 'milestone/update', goalId: goal.id, id: m.id, patch: { title: e.target.value } })}
                />
                <input
                  type="date" value={m.date} min={YEAR_START} max={YEAR_END} aria-label={`Date for ${m.title || 'untitled milestone'}`}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === '' || isIn2027(value)) dispatch({ type: 'milestone/update', goalId: goal.id, id: m.id, patch: { date: value } });
                  }}
                />
                <button type="button" className="icon-button" aria-label={`Delete milestone ${m.title || 'untitled'}`} onClick={() => dispatch({ type: 'milestone/delete', goalId: goal.id, id: m.id })}>
                  <IconTrash />
                </button>
              </li>
            ))}
          </ul>
          <form
            className="milestone-add"
            onSubmit={(e) => {
              e.preventDefault();
              addMilestone();
            }}
          >
            <div className="field">
              <label htmlFor={id('new-ms')}>New milestone</label>
              <input id={id('new-ms')} type="text" value={newMilestone.title} onChange={(e) => setNewMilestone((n) => ({ ...n, title: e.target.value }))} />
            </div>
            <div className="field">
              <label htmlFor={id('new-msd')}>Date <span className="optional">optional</span></label>
              <input id={id('new-msd')} type="date" min={YEAR_START} max={YEAR_END} value={newMilestone.date} onChange={(e) => setNewMilestone((n) => ({ ...n, date: e.target.value }))} />
            </div>
            <button type="submit" className="button" disabled={newMilestone.title.trim() === ''}><IconPlus /> Add</button>
          </form>
        </section>

        <section aria-labelledby={id('basics-h')}>
          <h3 id={id('basics-h')}>The goal</h3>
          <div className="stack">
            <div className="field">
              <label htmlFor={id('title')}>Goal</label>
              <input
                id={id('title')} type="text" value={title} maxLength={200} aria-invalid={titleInvalid}
                aria-describedby={titleInvalid ? id('title-err') : undefined}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (e.target.value.trim() !== '') update({ title: e.target.value.trim() });
                }}
                onBlur={() => setTitle(goal.title)}
              />
              {titleInvalid && <p className="error" id={id('title-err')}>A goal needs a title. The last one is kept until you type a new one.</p>}
            </div>
            <div className="field">
              <label htmlFor={id('target')}>How you will measure it</label>
              <input id={id('target')} type="text" value={goal.target} maxLength={300} onChange={(e) => update({ target: e.target.value })} />
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor={id('deadline')}>Deadline</label>
                <input
                  id={id('deadline')} type="date" value={deadline} min={YEAR_START} max={YEAR_END} aria-invalid={deadlineInvalid}
                  aria-describedby={deadlineInvalid ? id('deadline-err') : undefined}
                  onChange={(e) => {
                    setDeadline(e.target.value);
                    if (isIn2027(e.target.value)) update({ deadline: e.target.value });
                  }}
                  onBlur={() => setDeadline(goal.deadline)}
                />
                {deadlineInvalid && <p className="error" id={id('deadline-err')}>Pick a date in 2027. The last deadline is kept until you do.</p>}
              </div>
              <div className="field">
                <label htmlFor={id('category')}>Category</label>
                <select id={id('category')} value={goal.category} onChange={(e) => update({ category: e.target.value as Category })}>
                  {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </div>
            </div>
            <div className="field">
              <label htmlFor={id('why')}>Why it matters to you</label>
              <textarea id={id('why')} rows={3} value={goal.why} onChange={(e) => update({ why: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor={id('motive')}>Honestly, this goal is</label>
              <select id={id('motive')} value={goal.motive} onChange={(e) => update({ motive: e.target.value as Motive })}>
                <option value="">Not chosen</option>
                <option value="want">Something I want</option>
                <option value="should">Something I feel I should do</option>
              </select>
            </div>
          </div>
        </section>

        <section aria-labelledby={id('control-h')}>
          <h3 id={id('control-h')}>Control</h3>
          <div className="stack">
            <div className="field">
              <label htmlFor={id('type')}>Kind of goal</label>
              <select id={id('type')} value={goal.goalType} onChange={(e) => update({ goalType: e.target.value as GoalType })}>
                <option value="">Not chosen</option>
                <option value="outcome">Outcome goal (a result)</option>
                <option value="process">Process goal (something you do)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor={id('control')}>In my control: what I commit to</label>
              <textarea id={id('control')} rows={3} value={goal.control} onChange={(e) => update({ control: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor={id('notcontrol')}>Not in my control: what I let go of</label>
              <textarea id={id('notcontrol')} rows={2} value={goal.notControl} onChange={(e) => update({ notControl: e.target.value })} />
            </div>
          </div>
        </section>

        <section aria-labelledby={id('obstacle-h')}>
          <h3 id={id('obstacle-h')}>Obstacle and plans</h3>
          <div className="stack">
            <div className="field">
              <label htmlFor={id('best')}>Best outcome</label>
              <textarea id={id('best')} rows={2} value={goal.bestOutcome} onChange={(e) => update({ bestOutcome: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor={id('obstacle')}>Main inner obstacle</label>
              <textarea id={id('obstacle')} rows={2} value={goal.obstacle} onChange={(e) => update({ obstacle: e.target.value })} />
            </div>
            <ul className="rows">
              {goal.ifThens.map((plan, i) => (
                <li key={plan.id} className="ifthen-row">
                  <div className="field">
                    <label htmlFor={id(`if-${plan.id}`)}>If…</label>
                    <input id={id(`if-${plan.id}`)} type="text" value={plan.situation} onChange={(e) => update({ ifThens: goal.ifThens.map((p) => (p.id === plan.id ? { ...p, situation: e.target.value } : p)) })} />
                  </div>
                  <div className="field">
                    <label htmlFor={id(`then-${plan.id}`)}>then I will…</label>
                    <input id={id(`then-${plan.id}`)} type="text" value={plan.action} onChange={(e) => update({ ifThens: goal.ifThens.map((p) => (p.id === plan.id ? { ...p, action: e.target.value } : p)) })} />
                  </div>
                  <button type="button" className="icon-button" aria-label={`Remove if-then plan ${i + 1}`} onClick={() => update({ ifThens: goal.ifThens.filter((p) => p.id !== plan.id) })}>
                    <IconTrash />
                  </button>
                </li>
              ))}
            </ul>
            <div>
              <button type="button" className="button button-quiet" onClick={() => update({ ifThens: [...goal.ifThens, { id: newId(), situation: '', action: '' }] })}>
                <IconPlus /> Add an if–then plan
              </button>
            </div>
          </div>
        </section>

        <section aria-labelledby={id('conf-h')}>
          <h3 id={id('conf-h')}>Confidence</h3>
          <div className="field">
            <label htmlFor={id('conf')}>
              <strong>{goal.confidence === null ? 'Not rated yet' : `${goal.confidence} out of 10`}</strong>
            </label>
            <input
              id={id('conf')} type="range" min={1} max={10} step={1} value={goal.confidence ?? CONFIDENCE_FLOOR}
              aria-valuetext={goal.confidence === null ? 'Not rated yet' : `${goal.confidence} out of 10`}
              onChange={(e) => update({ confidence: Number(e.target.value) })}
            />
            <div className="range-scale" aria-hidden="true"><span>1</span><span>{CONFIDENCE_FLOOR}</span><span>10</span></div>
          </div>
          {goal.confidence !== null && goal.confidence < CONFIDENCE_FLOOR && (
            <p className="callout callout-warm">Below {CONFIDENCE_FLOOR}: shrink the goal or add a nearer first milestone, then rate it again.</p>
          )}
          {done > 0 && (
            <div className="proof">
              <p><strong>What you have already done for this goal</strong></p>
              <ul className="bullet-list">
                {goal.milestones.filter((m) => m.done).map((m) => (
                  <li key={m.id}>{m.title || 'Untitled milestone'}{m.doneAt ? <span className="muted"> · {formatShort(m.doneAt)}</span> : null}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {races.length > 0 && (
          <section aria-labelledby={id('races-h')}>
            <h3 id={id('races-h')}>Linked races</h3>
            <ul className="plain-list">
              {races.map((r) => (
                <li key={r.id}>
                  <button type="button" className="link-button" onClick={() => open({ kind: 'race-form', id: r.id })}>{r.name}</button>{' '}
                  <span className="muted">{formatShort(r.date)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="danger-zone" aria-label="Archive or delete">
          <button type="button" className="button" onClick={() => update({ archived: !goal.archived })}>
            <IconArchive /> {goal.archived ? 'Restore from archive' : 'Archive'}
          </button>
          <button type="button" className="button button-danger-quiet" onClick={() => setConfirmDelete(true)}>
            <IconTrash /> Delete goal
          </button>
          <p className="muted small">
            {goal.archived
              ? 'Archived goals are hidden from the calendar.'
              : 'Archiving hides a goal you have let go of. Unless it was achieved, its points leave the plan.'}
          </p>
        </section>
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title="Delete this goal?"
          confirmLabel="Delete goal"
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            dispatch({ type: 'goal/delete', id: goal.id });
            onClose();
          }}
        >
          <p>“{goal.title}” and its {goal.milestones.length} milestone{goal.milestones.length === 1 ? '' : 's'} will be removed, along with any elevation they earned. This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}
