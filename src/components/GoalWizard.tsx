import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Step } from '../data/research';
import { YEAR_END, YEAR_START, formatShort, isIn2027 } from '../lib/dates';
import { CONFIDENCE_FLOOR, planGaps } from '../lib/goals';
import { newId } from '../lib/ids';
import { POINTS } from '../lib/points';
import { useStore } from '../state/store';
import { CATEGORIES } from '../types';
import type { Category, Goal, GoalType, IfThen, Milestone, Motive, YMD } from '../types';
import { IconChevronLeft, IconChevronRight, IconPlus, IconTrash } from './Icons';
import { Modal } from './Modal';
import { PrinciplePanel } from './PrinciplePanel';

interface StepInfo {
  step: Step;
  title: string;
  lead: string;
}

const STEPS: StepInfo[] = [
  { step: 'specific', title: 'Name the summit', lead: 'Say exactly what you want, how you will measure it, and by when.' },
  { step: 'why', title: 'Why it matters to you', lead: 'Write the reason in your own words. Not what you should want: what you actually want.' },
  { step: 'control', title: 'What is in your control', lead: 'Separate the result you hope for from the work you can decide to do.' },
  { step: 'obstacle', title: 'Best outcome, main obstacle', lead: 'Picture it going well, then name the thing inside you most likely to get in the way. An obstacle is something to plan around and learn from, not a reason to stop.' },
  { step: 'ifthen', title: 'If–then plans', lead: 'Decide now what you will do when the obstacle shows up.' },
  { step: 'milestones', title: 'Milestones', lead: 'Break the climb into dated steps, starting with one concrete first action. About one a month or one a quarter works well.' },
  { step: 'confidence', title: 'Confidence check', lead: 'How confident are you that you will do this, from 1 to 10?' },
];


interface Draft {
  title: string;
  target: string;
  deadline: string;
  category: Category;
  why: string;
  motive: Motive;
  goalType: GoalType;
  control: string;
  notControl: string;
  bestOutcome: string;
  obstacle: string;
  ifThens: IfThen[];
  milestones: Milestone[];
  confidence: number | null;
}

const STEP_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'];

const blankIfThen = (): IfThen => ({ id: newId(), situation: '', action: '' });
const blankMilestone = (date: YMD | '' = ''): Milestone => ({ id: newId(), title: '', date, done: false, doneAt: null });

/** Quarter-end dates that fall before the deadline, plus the deadline itself is left to the goal. */
function quarterDates(deadline: string): YMD[] {
  return ['2027-03-31', '2027-06-30', '2027-09-30'].filter((d) => isIn2027(deadline) && d < deadline);
}

interface Props {
  initialDeadline?: YMD;
  onClose: () => void;
}

export function GoalWizard({ initialDeadline, onClose }: Props) {
  const { dispatch, today } = useStore();
  const [index, setIndex] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => ({
    title: '', target: '', deadline: initialDeadline ?? '', category: 'Race/Training', why: '', motive: '', goalType: '',
    control: '', notControl: '', bestOutcome: '', obstacle: '', ifThens: [blankIfThen()], milestones: [blankMilestone()], confidence: null,
  }));
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const info = STEPS[index]!;
  const isLast = index === STEPS.length - 1;
  const titleError = draft.title.trim() === '' ? 'Give the goal a title.' : null;
  const deadlineError = !isIn2027(draft.deadline) ? 'Pick a deadline in 2027.' : null;
  const basicsValid = !titleError && !deadlineError;
  const dirty = draft.title.trim() !== '' || draft.why.trim() !== '' || draft.target.trim() !== '';

  const requestClose = () => {
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };

  const goTo = (next: number) => {
    if (!basicsValid) {
      setShowErrors(true);
      setIndex(0);
      return;
    }
    setConfirmDiscard(false);
    setIndex(Math.max(0, Math.min(STEPS.length - 1, next)));
  };

  const buildGoal = (): Goal => {
    return {
      id: newId(),
      title: draft.title.trim(),
      target: draft.target.trim(),
      deadline: draft.deadline,
      category: draft.category,
      why: draft.why.trim(),
      motive: draft.motive,
      goalType: draft.goalType,
      control: draft.control.trim(),
      notControl: draft.notControl.trim(),
      bestOutcome: draft.bestOutcome.trim(),
      obstacle: draft.obstacle.trim(),
      ifThens: draft.ifThens
        .map((p) => ({ ...p, situation: p.situation.trim(), action: p.action.trim() }))
        .filter((p) => p.situation !== '' || p.action !== ''),
      milestones: draft.milestones
        .map((m) => ({ ...m, title: m.title.trim(), date: isIn2027(m.date) ? m.date : ('' as const) }))
        .filter((m) => m.title !== ''),
      confidence: draft.confidence,
      achieved: false,
      achievedAt: null,
      archived: false,
      createdAt: today,
    };
  };

  const save = () => {
    if (!basicsValid) {
      setShowErrors(true);
      setIndex(0);
      return;
    }
    const goal = buildGoal();
    dispatch({ type: 'goal/add', goal });
    onClose();
    // Land on the new goal's card when it is on screen (otherwise focus returns to the opener).
    requestAnimationFrame(() => document.getElementById(`goal-link-${goal.id}`)?.focus());
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (isLast) save();
    else goTo(index + 1);
  };

  const updateIfThen = (id: string, patch: Partial<IfThen>) =>
    set('ifThens', draft.ifThens.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const updateMilestone = (id: string, patch: Partial<Milestone>) =>
    set('milestones', draft.milestones.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  const suggested = quarterDates(draft.deadline).filter((d) => !draft.milestones.some((m) => m.date === d));
  const lowConfidence = draft.confidence !== null && draft.confidence < CONFIDENCE_FLOOR;
  const finalGaps = isLast ? planGaps(buildGoal()).filter((g) => g.step !== 'confidence') : [];

  return (
    <Modal
      title={info.title}
      eyebrow={`New goal · Step ${index + 1} of ${STEPS.length}`}
      size="large"
      onClose={requestClose}
    >
      <form className="wizard" onSubmit={onSubmit} noValidate>
        <ol className="wizard-progress" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s.step} className={i === index ? 'is-current' : i < index ? 'is-done' : undefined} aria-current={i === index ? 'step' : undefined}>
              <span className="visually-hidden">
                Step {i + 1}: {s.title}
              </span>
            </li>
          ))}
        </ol>
        <p className="lead">{info.lead}</p>

        {index === 0 && (
          <div className="stack">
            <div className="field">
              <label htmlFor="gw-title">Goal</label>
              <input
                id="gw-title" type="text" value={draft.title} maxLength={200} autoFocus required
                placeholder="e.g. Finish my first 70.3"
                aria-invalid={showErrors && !!titleError} aria-describedby={showErrors && titleError ? 'gw-title-err' : undefined}
                onChange={(e) => set('title', e.target.value)}
              />
              {showErrors && titleError && <p className="error" id="gw-title-err">{titleError}</p>}
            </div>
            <div className="field">
              <label htmlFor="gw-target">How will you measure it? <span className="optional">optional</span></label>
              <input
                id="gw-target" type="text" value={draft.target} maxLength={300}
                placeholder="e.g. Cross the line under 5:30"
                onChange={(e) => set('target', e.target.value)}
              />
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor="gw-deadline">Deadline</label>
                <input
                  id="gw-deadline" type="date" value={draft.deadline} min={YEAR_START} max={YEAR_END} required
                  aria-invalid={showErrors && !!deadlineError} aria-describedby={showErrors && deadlineError ? 'gw-deadline-err' : undefined}
                  onChange={(e) => set('deadline', e.target.value)}
                />
                {showErrors && deadlineError && <p className="error" id="gw-deadline-err">{deadlineError}</p>}
              </div>
              <div className="field">
                <label htmlFor="gw-category">Category</label>
                <select id="gw-category" value={draft.category} onChange={(e) => set('category', e.target.value as Category)}>
                  {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </div>
            </div>
          </div>
        )}

        {index === 1 && (
          <div className="stack">
            <div className="field">
              <label htmlFor="gw-why">Why does this matter to you? <span className="optional">optional</span></label>
              <textarea id="gw-why" rows={5} value={draft.why} autoFocus aria-describedby="gw-why-help" onChange={(e) => set('why', e.target.value)} />
              <p className="help" id="gw-why-help">Prompts: What kind of life does this goal serve? Who or what is it for? What will keep you going when training gets hard?</p>
            </div>
            <fieldset className="choice">
              <legend>Honestly, is this goal… <span className="optional">optional</span></legend>
              <label className="choice-option">
                <input type="radio" name="gw-motive" checked={draft.motive === 'want'} onChange={() => set('motive', 'want')} />
                <span><strong>Something I want</strong> I would choose it even if nobody knew about it.</span>
              </label>
              <label className="choice-option">
                <input type="radio" name="gw-motive" checked={draft.motive === 'should'} onChange={() => set('motive', 'should')} />
                <span><strong>Something I feel I should do</strong> It comes mostly from pressure, guilt or other people’s expectations.</span>
              </label>
            </fieldset>
            {draft.motive === 'should' && (
              <div className="callout callout-warm" role="status">
                <p><strong>Worth a rethink.</strong> Can you reframe this so it is yours, for example by changing what you are aiming at or why? If not, it is fine to drop it and put the effort into a goal you want.</p>
                <div className="button-row">
                  <button type="button" className="button" onClick={() => goTo(0)}><IconChevronLeft /> Reframe the goal</button>
                </div>
              </div>
            )}
          </div>
        )}

        {index === 2 && (
          <div className="stack">
            <fieldset className="choice">
              <legend>What kind of goal is this? <span className="optional">optional</span></legend>
              <label className="choice-option">
                <input type="radio" name="gw-type" checked={draft.goalType === 'outcome'} onChange={() => set('goalType', 'outcome')} />
                <span><strong>Outcome goal</strong> A result, such as a finish time or a placing. Part of it depends on things you do not decide.</span>
              </label>
              <label className="choice-option">
                <input type="radio" name="gw-type" checked={draft.goalType === 'process'} onChange={() => set('goalType', 'process')} />
                <span><strong>Process goal</strong> Something you do, such as four sessions a week. Showing up is the whole goal.</span>
              </label>
            </fieldset>
            {draft.goalType === 'outcome' && (
              <p className="callout" role="status">Keep the result as the target, and put a process you fully control next to it below, such as sessions per week.</p>
            )}
            <div className="field">
              <label htmlFor="gw-control">In my control: what I commit to <span className="optional">optional</span></label>
              <textarea
                id="gw-control" rows={3} value={draft.control}
                placeholder="e.g. Four sessions a week, sleep, pacing plan, fuelling on race day"
                onChange={(e) => set('control', e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="gw-notcontrol">Not in my control: what I let go of <span className="optional">optional</span></label>
              <textarea
                id="gw-notcontrol" rows={2} value={draft.notControl}
                placeholder="e.g. Weather, who else turns up, my finishing place"
                onChange={(e) => set('notControl', e.target.value)}
              />
            </div>
          </div>
        )}

        {index === 3 && (
          <div className="stack">
            <div className="field">
              <label htmlFor="gw-best">The best outcome: what would it feel like? <span className="optional">optional</span></label>
              <textarea id="gw-best" rows={3} value={draft.bestOutcome} autoFocus onChange={(e) => set('bestOutcome', e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="gw-obstacle">Your main inner obstacle <span className="optional">optional</span></label>
              <textarea
                id="gw-obstacle" rows={3} value={draft.obstacle}
                placeholder="A habit, feeling or excuse of your own, not the weather"
                onChange={(e) => set('obstacle', e.target.value)}
              />
            </div>
          </div>
        )}

        {index === 4 && (
          <div className="stack">
            {draft.obstacle.trim() !== '' && (
              <p className="callout">Your obstacle: <strong>{draft.obstacle.trim()}</strong>. Write the first plan for the moment it shows up.</p>
            )}
            <ul className="rows">
              {draft.ifThens.map((plan, i) => (
                <li key={plan.id} className="ifthen-row">
                  <div className="field">
                    <label htmlFor={`gw-if-${plan.id}`}>If… <span className="visually-hidden">(plan {i + 1})</span></label>
                    <input id={`gw-if-${plan.id}`} type="text" value={plan.situation} placeholder="it is 6am and I want to skip the swim" onChange={(e) => updateIfThen(plan.id, { situation: e.target.value })} />
                  </div>
                  <div className="field">
                    <label htmlFor={`gw-then-${plan.id}`}>then I will… <span className="visually-hidden">(plan {i + 1})</span></label>
                    <input id={`gw-then-${plan.id}`} type="text" value={plan.action} placeholder="put my kit on and do the first ten minutes" onChange={(e) => updateIfThen(plan.id, { action: e.target.value })} />
                  </div>
                  <button type="button" className="icon-button" aria-label={`Remove plan ${i + 1}`} onClick={() => set('ifThens', draft.ifThens.filter((p) => p.id !== plan.id))}>
                    <IconTrash />
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="button button-quiet" onClick={() => set('ifThens', [...draft.ifThens, blankIfThen()])}>
              <IconPlus /> Add another plan
            </button>
          </div>
        )}

        {index === 5 && (
          <div className="stack">
            <p className="muted">
              Deadline: {formatShort(draft.deadline)}. Each milestone you tick off is worth {POINTS.milestone} point of elevation. Milestones without a title are not saved.
            </p>
            <p className="help">When you pick dates, think about how long something similar actually took you last time, then add some buffer.</p>
            <ul className="rows">
              {draft.milestones.map((m, i) => (
                <li key={m.id} className="milestone-row">
                  <div className="field">
                    <label htmlFor={`gw-ms-${m.id}`}>Milestone {i + 1}{i === 0 && <span className="optional"> your first action</span>}</label>
                    <input id={`gw-ms-${m.id}`} type="text" value={m.title} placeholder="e.g. First open-water swim" onChange={(e) => updateMilestone(m.id, { title: e.target.value })} />
                  </div>
                  <div className="field">
                    <label htmlFor={`gw-msd-${m.id}`}>Date <span className="visually-hidden">for milestone {i + 1}</span></label>
                    <input id={`gw-msd-${m.id}`} type="date" value={m.date} min={YEAR_START} max={YEAR_END} onChange={(e) => updateMilestone(m.id, { date: e.target.value })} />
                  </div>
                  <button type="button" className="icon-button" aria-label={`Remove milestone ${i + 1}`} onClick={() => set('milestones', draft.milestones.filter((x) => x.id !== m.id))}>
                    <IconTrash />
                  </button>
                </li>
              ))}
            </ul>
            <div className="button-row">
              <button type="button" className="button button-quiet" onClick={() => set('milestones', [...draft.milestones, blankMilestone()])}>
                <IconPlus /> Add a milestone
              </button>
              {suggested.length > 0 && (
                <button
                  type="button" className="button button-quiet"
                  onClick={() => set('milestones', [...draft.milestones.filter((m) => m.title.trim() !== '' || m.date !== ''), ...suggested.map((d) => blankMilestone(d))])}
                >
                  <IconPlus /> Add quarter-end dates ({suggested.map((d) => formatShort(d).slice(4)).join(', ')})
                </button>
              )}
            </div>
          </div>
        )}

        {index === 6 && (
          <div className="stack">
            <div className="field">
              <label htmlFor="gw-confidence">
                Confidence: <strong>{draft.confidence === null ? 'not rated yet' : `${draft.confidence} out of 10`}</strong>
              </label>
              <input
                id="gw-confidence" type="range" min={1} max={10} step={1} value={draft.confidence ?? CONFIDENCE_FLOOR}
                aria-valuetext={draft.confidence === null ? 'Not rated yet' : `${draft.confidence} out of 10`}
                onChange={(e) => set('confidence', Number(e.target.value))}
                onPointerDown={() => { if (draft.confidence === null) set('confidence', CONFIDENCE_FLOOR); }}
                onKeyDown={(e) => {
                  // The first arrow or page key on an unrated slider records the value it is resting on.
                  // Tab and every other key leave it unrated; Home and End act natively (1 and 10).
                  if (draft.confidence === null && STEP_KEYS.includes(e.key)) {
                    e.preventDefault();
                    set('confidence', CONFIDENCE_FLOOR);
                  }
                }}
              />
              <div className="range-scale" aria-hidden="true"><span>1</span><span>{CONFIDENCE_FLOOR}</span><span>10</span></div>
            </div>
            {lowConfidence && (
              <div className="callout callout-warm" role="status">
                <p>
                  <strong>Below {CONFIDENCE_FLOOR}.</strong> Before you save, make the climb easier to start: shrink the goal, or add a nearer first milestone. Then rate it again.
                </p>
                <div className="button-row">
                  <button type="button" className="button" onClick={() => goTo(0)}><IconChevronLeft /> Shrink the goal</button>
                  <button type="button" className="button" onClick={() => goTo(5)}><IconChevronLeft /> Add a milestone</button>
                </div>
              </div>
            )}
            {finalGaps.length > 0 && (
              <div className="callout">
                <p><strong>Still thin.</strong> You can save now and fill these in later from the goal’s page.</p>
                <ul className="bullet-list">
                  {finalGaps.map((gap) => <li key={gap.step + gap.message}>{gap.message}</li>)}
                </ul>
              </div>
            )}
            <dl className="summary">
              <div><dt>Goal</dt><dd>{draft.title || '—'}</dd></div>
              <div><dt>Deadline</dt><dd>{formatShort(draft.deadline) || '—'}</dd></div>
              <div><dt>Milestones</dt><dd>{draft.milestones.filter((m) => m.title.trim() !== '').length}</dd></div>
              <div><dt>If–then plans</dt><dd>{draft.ifThens.filter((p) => p.situation.trim() !== '' || p.action.trim() !== '').length}</dd></div>
            </dl>
          </div>
        )}

        <PrinciplePanel key={info.step} step={info.step} />

        {confirmDiscard && (
          <div className="callout callout-warm" role="alert">
            <p><strong>Discard this goal?</strong> What you have typed will be lost.</p>
            <div className="button-row">
              <button type="button" className="button" onClick={() => setConfirmDiscard(false)} autoFocus>Keep editing</button>
              <button type="button" className="button button-danger" onClick={onClose}>Discard</button>
            </div>
          </div>
        )}

        <div className="wizard-nav">
          <button type="button" className="button" onClick={() => goTo(index - 1)} disabled={index === 0}>
            <IconChevronLeft /> Back
          </button>
          <span className="spacer" />
          {index > 0 && !isLast && (
            <button type="button" className="button button-quiet" onClick={save}>Save now, finish later</button>
          )}
          {index > 0 && !isLast && (
            <button type="button" className="button" onClick={() => goTo(index + 1)}>Skip</button>
          )}
          <button type="submit" className="button button-primary">
            {isLast ? 'Save goal' : <>Next <IconChevronRight /></>}
          </button>
        </div>
      </form>
    </Modal>
  );
}
