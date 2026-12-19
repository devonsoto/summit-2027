import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { YEAR_END, YEAR_START, isIn2027 } from '../lib/dates';
import { newId } from '../lib/ids';
import { POINTS } from '../lib/points';
import { RACE_MOMENTS, hasHurtPlan, plannedMoments, sanitiseMentalPlan } from '../lib/sportPsych';
import { useStore } from '../state/store';
import { PRIORITIES, RACE_STATUSES, RACE_TYPES } from '../types';
import type { Priority, Race, RaceStatus, RaceType, YMD } from '../types';
import { IconTrash } from './Icons';
import { ConfirmDialog, Modal } from './Modal';
import { MomentGuidance, SafetyNote } from './SportPsych';

export const STATUS_LABEL: Record<RaceStatus, string> = {
  planned: 'Planned',
  finished: 'Finished',
  'dns-dnf': 'DNS / DNF',
};
export const PRIORITY_HELP: Record<Priority, string> = {
  A: 'A · the one the year is built around',
  B: 'B · important, raced hard',
  C: 'C · training race, for practice',
};

interface Props {
  raceId?: string;
  initialDate?: YMD;
  onClose: () => void;
}

export function RaceForm({ raceId, initialDate, onClose }: Props) {
  const { data, dispatch, today } = useStore();
  const existing = raceId ? data.races.find((r) => r.id === raceId) : undefined;
  const [race, setRace] = useState<Race>(
    () =>
      existing ?? {
        id: newId(), name: '', date: initialDate ?? '', type: 'Triathlon', distance: '', location: '', priority: 'B',
        goalTime: '', goalId: null, status: 'planned', finishedAt: null, resultTime: '', notes: '',
      },
  );
  const [showErrors, setShowErrors] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = <K extends keyof Race>(key: K, value: Race[K]) => setRace((r) => ({ ...r, [key]: value }));

  const missing = raceId !== undefined && !existing;
  useEffect(() => {
    if (missing) onClose();
  }, [missing, onClose]);
  if (missing) return null;

  const nameError = race.name.trim() === '' ? 'Give the race a name.' : null;
  const dateError = !isIn2027(race.date) ? 'Pick a date in 2027.' : null;
  const goals = data.goals.filter((g) => !g.archived || g.id === race.goalId);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (nameError || dateError) {
      setShowErrors(true);
      return;
    }
    const clean: Race = {
      ...race,
      name: race.name.trim(),
      distance: race.distance.trim(),
      location: race.location.trim(),
      goalTime: race.goalTime.trim(),
      resultTime: race.resultTime.trim(),
      notes: race.notes.trim(),
    };
    // Blank moments are not stored; a race with nothing written has no mental plan at all.
    const mentalPlan = sanitiseMentalPlan(race.mentalPlan);
    if (mentalPlan) clean.mentalPlan = mentalPlan;
    else delete clean.mentalPlan;
    if (existing) {
      const { id: _id, finishedAt: _finishedAt, ...patch } = clean;
      dispatch({ type: 'race/update', id: existing.id, patch: { ...patch, mentalPlan }, today });
    } else {
      dispatch({ type: 'race/add', race: clean, today });
    }
    onClose();
  };

  return (
    <Modal title={existing ? 'Edit race' : 'Add a race'} size="large" onClose={onClose}>
      <form className="stack" onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="rf-name">Race</label>
          <input
            id="rf-name" type="text" value={race.name} maxLength={200} data-autofocus={existing ? undefined : ''} required
            aria-invalid={showErrors && !!nameError} aria-describedby={showErrors && nameError ? 'rf-name-err' : undefined}
            onChange={(e) => set('name', e.target.value)}
          />
          {showErrors && nameError && <p className="error" id="rf-name-err">{nameError}</p>}
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="rf-date">Date</label>
            <input
              id="rf-date" type="date" value={race.date} min={YEAR_START} max={YEAR_END} required
              aria-invalid={showErrors && !!dateError} aria-describedby={showErrors && dateError ? 'rf-date-err' : undefined}
              onChange={(e) => set('date', e.target.value)}
            />
            {showErrors && dateError && <p className="error" id="rf-date-err">{dateError}</p>}
            <p className="help">Leave buffer either side for travel, taper and recovery.</p>
          </div>
          <div className="field">
            <label htmlFor="rf-type">Type</label>
            <select id="rf-type" value={race.type} onChange={(e) => set('type', e.target.value as RaceType)}>
              {RACE_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="rf-distance">Distance or format <span className="optional">optional</span></label>
            <input id="rf-distance" type="text" value={race.distance} maxLength={200} placeholder="e.g. 70.3, Doubles, Half marathon" onChange={(e) => set('distance', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="rf-location">Location <span className="optional">optional</span></label>
            <input id="rf-location" type="text" value={race.location} maxLength={200} onChange={(e) => set('location', e.target.value)} />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="rf-priority">Priority</label>
            <select id="rf-priority" value={race.priority} onChange={(e) => set('priority', e.target.value as Priority)}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_HELP[p]}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="rf-goaltime">Goal time <span className="optional">optional</span></label>
            <input id="rf-goaltime" type="text" value={race.goalTime} maxLength={50} placeholder="e.g. 5:30:00" onChange={(e) => set('goalTime', e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="rf-goal">Linked goal <span className="optional">optional</span></label>
          <select id="rf-goal" value={race.goalId ?? ''} onChange={(e) => set('goalId', e.target.value === '' ? null : e.target.value)}>
            <option value="">No linked goal</option>
            {goals.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
          </select>
          <p className="help">A race result is an outcome. Link the goal that holds the process you control for it, such as sessions per week.</p>
        </div>
        <div className="field-row">
          <div className="field">
            <label htmlFor="rf-status">Status</label>
            <select id="rf-status" value={race.status} aria-describedby="rf-status-help" onChange={(e) => set('status', e.target.value as RaceStatus)}>
              {RACE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
            <p className="help" id="rf-status-help">
              {race.status === 'dns-dnf'
                ? 'A race you did not start or finish leaves the plan, so it does not hold the mountain back.'
                : `Finishing a race is worth ${POINTS.race} points of elevation.`}
            </p>
          </div>
          <div className="field">
            <label htmlFor="rf-result">Result time <span className="optional">optional</span></label>
            <input id="rf-result" type="text" value={race.resultTime} maxLength={50} onChange={(e) => set('resultTime', e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="rf-notes">Notes <span className="optional">optional</span></label>
          <textarea id="rf-notes" rows={3} value={race.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>
        <details className="mental" open={plannedMoments(race) > 0 || undefined}>
          <summary>
            Mental plan <span className="optional">optional</span>
            <span className="muted"> · {plannedMoments(race)} of {RACE_MOMENTS.length} moments written{hasHurtPlan(race) ? ' · ready for the hard part' : ''}</span>
          </summary>
          <div className="stack mental-body">
            <p className="help">Decide now what you will think and do at each point of the race. A few words each is enough.</p>
            {RACE_MOMENTS.map(({ moment, label, prompt }) => (
              <div className="field" key={moment}>
                <label htmlFor={`rf-mp-${moment}`}>{label}</label>
                <p className="help" id={`rf-mp-${moment}-help`}>{prompt}</p>
                {moment === 'when-it-hurts' && <SafetyNote />}
                <textarea
                  id={`rf-mp-${moment}`} rows={2} maxLength={2000} aria-describedby={`rf-mp-${moment}-help`}
                  value={race.mentalPlan?.[moment] ?? ''}
                  onChange={(e) => set('mentalPlan', { ...race.mentalPlan, [moment]: e.target.value })}
                />
                <MomentGuidance moment={moment} label={label} />
              </div>
            ))}
          </div>
        </details>
        <div className="form-actions">
          {existing && (
            <button type="button" className="button button-danger-quiet" onClick={() => setConfirmDelete(true)}>
              <IconTrash /> Delete
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary">{existing ? 'Save race' : 'Add race'}</button>
        </div>
      </form>

      {confirmDelete && existing && (
        <ConfirmDialog
          title="Delete this race?"
          confirmLabel="Delete race"
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            dispatch({ type: 'race/delete', id: existing.id });
            onClose();
          }}
        >
          <p>“{existing.name}” will be removed, along with any elevation it earned. This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}
