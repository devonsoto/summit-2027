import { CAMPS, campIndexFor } from '../lib/camps';
import { POINTS } from '../lib/points';
import { useStore } from '../state/store';
import { useUi } from '../state/ui';
import { ElevationProfile } from './ElevationProfile';
import { IconCheck, IconPlus } from './Icons';

export function ProgressView() {
  const { elevation, data } = useStore();
  const { open, setView } = useUi();
  const reached = campIndexFor(elevation.progress);
  const nothingYet = data.goals.length === 0 && data.races.length === 0;
  const rows = [
    { label: 'Goals achieved', done: elevation.goalsAchieved, total: elevation.goalsTotal, each: POINTS.goal },
    { label: 'Races finished', done: elevation.racesFinished, total: elevation.racesTotal, each: POINTS.race },
    { label: 'Milestones ticked off', done: elevation.milestonesDone, total: elevation.milestonesTotal, each: POINTS.milestone },
    { label: 'Weekly check-ins', done: elevation.checkInsDone, total: 52, each: POINTS.checkIn },
  ];

  return (
    <section aria-labelledby="progress-h">
      <div className="view-head">
        <div>
          <h2 id="progress-h">Progress</h2>
          <p className="muted">Your elevation profile for the year: what the plan asks for by each week, and what you have actually done.</p>
        </div>
      </div>

      {nothingYet && (
        <div className="empty">
          <h3>Only the weekly check-ins are on the profile so far</h3>
          <p>The dashed line is the plan. Add a goal or a race and it takes the shape of your year; the solid line follows as you tick things off.</p>
          <div className="button-row">
            <button type="button" className="button button-primary" onClick={() => open({ kind: 'goal-wizard' })}><IconPlus /> Set a goal</button>
            <button type="button" className="button" onClick={() => open({ kind: 'race-form' })}><IconPlus /> Add a race</button>
          </div>
        </div>
      )}

      <div className="card">
        <h3>Elevation profile</h3>
        <ElevationProfile />
      </div>

      <div className="progress-grid">
        <div className="card stack">
          <h3>Camps</h3>
          <ol className="camps">
            {CAMPS.map((camp) => {
              const needed = Math.ceil(camp.at * elevation.planned - 1e-9);
              const isReached = camp.index <= reached;
              const toGo = Math.max(0, needed - elevation.earned);
              return (
                <li key={camp.index} className={isReached ? 'is-reached' : undefined}>
                  <span className="camp-mark" aria-hidden="true">{isReached && <IconCheck size={14} />}</span>
                  <span className="camp-name">{camp.name}</span>
                  <span className="muted small">
                    {Math.round(camp.at * 100)}% · {needed} pts · {isReached ? 'reached' : `${toGo} to go`}
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="small muted">Camps mark real progress through your own plan. Nothing is taken away if a week is missed.</p>
        </div>

        <div className="card stack">
          <h3>Where the elevation comes from</h3>
          <table className="breakdown">
            <thead>
              <tr><th scope="col">Source</th><th scope="col">Done</th><th scope="col">Points</th></tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  <td>{row.done} of {row.total}</td>
                  <td>{row.done * row.each} of {row.total * row.each}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><th scope="row">Total</th><td /><td>{elevation.earned} of {elevation.planned}</td></tr>
            </tfoot>
          </table>
          <div>
            <button type="button" className="button button-quiet" onClick={() => setView('checkin')}>Go to this week’s check-in</button>
          </div>
        </div>
      </div>
    </section>
  );
}
