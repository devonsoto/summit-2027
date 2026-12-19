import { diffDays, formatLong, formatShort, relativeDays } from '../lib/dates';
import { hasHurtPlan } from '../lib/sportPsych';
import { useStore } from '../state/store';
import { useUi } from '../state/ui';
import { IconCheck, IconEdit, IconPlus, IconUndo } from './Icons';
import { STATUS_LABEL } from './RaceForm';

export function RacesView() {
  const { data, dispatch, today } = useStore();
  const { open } = useUi();
  const races = [...data.races].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  const next = races.find((r) => r.status === 'planned' && r.date >= today);
  const daysToNext = next ? diffDays(today, next.date) : null;

  return (
    <section aria-labelledby="races-h">
      <div className="view-head">
        <div>
          <h2 id="races-h">Races</h2>
          <p className="muted">Your 2027 start lines. Rank each one A, B or C so the year has a shape.</p>
        </div>
        {races.length > 0 && (
          <button type="button" className="button button-primary" onClick={() => open({ kind: 'race-form' })}>
            <IconPlus /> Add race
          </button>
        )}
      </div>

      {next && daysToNext !== null && (
        <div className="countdown" role="status">
          <p className="countdown-number">
            <strong>{daysToNext}</strong>
            <span>{daysToNext === 1 ? 'day' : 'days'}</span>
          </p>
          <div>
            <p className="eyebrow">Next race</p>
            <p className="countdown-name">{next.name}</p>
            <p className="muted">
              {formatLong(next.date)}
              {next.location ? ` · ${next.location}` : ''}
              {daysToNext === 0 ? ' · today' : ''}
            </p>
          </div>
        </div>
      )}

      {races.length === 0 ? (
        <div className="empty">
          <h3>No races yet</h3>
          <p>Add the races you are thinking about for 2027. They appear on the calendar, and each finish adds elevation.</p>
          <button type="button" className="button button-primary" onClick={() => open({ kind: 'race-form' })}>
            <IconPlus /> Add your first race
          </button>
        </div>
      ) : (
        <ul className="race-list">
          {races.map((race) => {
            const goal = race.goalId ? data.goals.find((g) => g.id === race.goalId) : undefined;
            return (
              <li key={race.id} className={`card race-row status-${race.status}`}>
                <div className={`priority priority-${race.priority}`} aria-label={`Priority ${race.priority}`}>{race.priority}</div>
                <div className="race-main">
                  <h3>{race.name}</h3>
                  <p>
                    {formatShort(race.date)} <span className="muted">· {relativeDays(today, race.date)}</span>
                  </p>
                  <p className="card-meta">
                    <span className="tag">{race.type}</span>
                    {race.distance && <span className="tag">{race.distance}</span>}
                    {race.location && <span className="tag">{race.location}</span>}
                    <span className={race.status === 'finished' ? 'tag tag-accent' : 'tag'}>{STATUS_LABEL[race.status]}</span>
                    {hasHurtPlan(race) && <span className="tag tag-owned"><IconCheck size={13} /> Mental plan ready</span>}
                  </p>
                  {(race.goalTime || race.resultTime) && (
                    <p className="small">
                      {race.goalTime && <>Goal {race.goalTime}</>}
                      {race.goalTime && race.resultTime && ' · '}
                      {race.resultTime && <>Result <strong>{race.resultTime}</strong></>}
                    </p>
                  )}
                  {goal && (
                    <p className="small">
                      For the goal{' '}
                      <button type="button" className="link-button" onClick={() => open({ kind: 'goal-detail', id: goal.id })}>{goal.title}</button>
                    </p>
                  )}
                  {race.notes && <p className="small muted notes">{race.notes}</p>}
                </div>
                <div className="race-actions">
                  {/* Offered from race day on; finishing early stays possible from the edit form. */}
                  {race.status === 'planned' && race.date <= today && (
                    <button type="button" className="button" onClick={() => dispatch({ type: 'race/update', id: race.id, patch: { status: 'finished' }, today })}>
                      <IconCheck /> Mark finished<span className="visually-hidden">: {race.name}</span>
                    </button>
                  )}
                  {race.status !== 'planned' && (
                    <button type="button" className="button" onClick={() => dispatch({ type: 'race/update', id: race.id, patch: { status: 'planned' }, today })}>
                      <IconUndo /> Back to planned<span className="visually-hidden">: {race.name}</span>
                    </button>
                  )}
                  <button type="button" className="button" onClick={() => open({ kind: 'race-form', id: race.id })}>
                    <IconEdit /> Edit<span className="visually-hidden"> {race.name}</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
