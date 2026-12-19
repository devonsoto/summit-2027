import { useState } from 'react';
import { diffDays, formatShort, relativeDays } from '../lib/dates';
import { PLAN_STEP_COUNT, isOwned, planGaps, planStepsComplete } from '../lib/goals';
import { useStore } from '../state/store';
import { useUi } from '../state/ui';
import type { Goal } from '../types';
import { IconCheck, IconPlus } from './Icons';
import { ProgressRing } from './ProgressRing';

type Filter = 'active' | 'achieved' | 'archived';

function matches(goal: Goal, filter: Filter): boolean {
  if (filter === 'archived') return goal.archived;
  if (goal.archived) return false;
  return filter === 'achieved' ? goal.achieved : !goal.achieved;
}

function daysLate(date: string, today: string): string {
  const days = diffDays(date, today);
  return days === 1 ? '1 day late' : `${days} days late`;
}

export function GoalsView() {
  const { data, today } = useStore();
  const { open } = useUi();
  const [filter, setFilter] = useState<Filter>('active');
  const counts: Record<Filter, number> = {
    active: data.goals.filter((g) => matches(g, 'active')).length,
    achieved: data.goals.filter((g) => matches(g, 'achieved')).length,
    archived: data.goals.filter((g) => matches(g, 'archived')).length,
  };
  const goals = data.goals.filter((g) => matches(g, filter)).sort((a, b) => a.deadline.localeCompare(b.deadline));

  return (
    <section aria-labelledby="goals-h">
      <div className="view-head">
        <div>
          <h2 id="goals-h">Goals</h2>
          <p className="muted">Each goal is set through seven short steps, so it is specific, yours, and planned for the hard days.</p>
        </div>
        {data.goals.length > 0 && (
          <button type="button" className="button button-primary" onClick={() => open({ kind: 'goal-wizard' })}>
            <IconPlus /> New goal
          </button>
        )}
      </div>

      {data.goals.length > 0 && (
        <div className="segmented" role="group" aria-label="Show goals">
          {(['active', 'achieved', 'archived'] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === 'active' ? 'Active' : f === 'achieved' ? 'Achieved' : 'Archived'} <span className="count">{counts[f]}</span>
            </button>
          ))}
        </div>
      )}

      {data.goals.length === 0 ? (
        <div className="empty">
          <h3>The mountain is still a blueprint</h3>
          <p>Set your first goal for 2027. Every milestone, race, weekly check-in and achieved goal adds elevation and builds the mountain above.</p>
          <button type="button" className="button button-primary" onClick={() => open({ kind: 'goal-wizard' })}>
            <IconPlus /> Set your first goal
          </button>
        </div>
      ) : goals.length === 0 ? (
        <p className="muted empty-line">No {filter} goals.</p>
      ) : (
        <ul className="card-grid">
          {goals.map((goal) => {
            const total = goal.milestones.length;
            const done = goal.milestones.filter((m) => m.done).length;
            const next = goal.milestones.filter((m) => !m.done && m.date !== '').sort((a, b) => a.date.localeCompare(b.date))[0];
            const overdue = !goal.achieved && goal.deadline < today;
            return (
              <li key={goal.id}>
                <article className={goal.achieved ? 'card goal-card is-achieved' : 'card goal-card'}>
                  <p className="card-meta">
                    <span className="tag">{goal.category}</span>
                    {goal.goalType !== '' && <span className="tag">{goal.goalType === 'outcome' ? 'Outcome' : 'Process'}</span>}
                    {isOwned(goal) && <span className="tag tag-owned">Yours</span>}
                    {goal.achieved && <span className="tag tag-accent"><IconCheck size={13} /> Achieved</span>}
                  </p>
                  <h3>
                    <button type="button" id={`goal-link-${goal.id}`} className="card-link" onClick={() => open({ kind: 'goal-detail', id: goal.id })}>
                      {goal.title}
                    </button>
                  </h3>
                  {goal.target && <p className="goal-target">{goal.target}</p>}
                  <p className={overdue ? 'due is-overdue' : 'due'}>
                    Due {formatShort(goal.deadline)} <span className="muted">· {relativeDays(today, goal.deadline)}</span>
                  </p>
                  <div className="progress-line">
                    <ProgressRing done={done} total={total} label={total > 0 ? `${done} of ${total} milestones done for ${goal.title}` : `No milestones yet for ${goal.title}`} />
                    <span>{total > 0 ? `${done} of ${total} milestones` : 'No milestones yet'}</span>
                  </div>
                  {next && (
                    <p className="small">
                      Next: {next.title} <span className="muted">· {formatShort(next.date)}</span>
                      {!goal.achieved && !goal.archived && next.date < today && (
                        <span className="is-overdue"> · {daysLate(next.date, today)}</span>
                      )}
                    </p>
                  )}
                  {!goal.achieved && planStepsComplete(goal) < PLAN_STEP_COUNT && (
                    <p className="small plan-note">
                      Plan {planStepsComplete(goal)} of {PLAN_STEP_COUNT} steps
                      {planGaps(goal).some((g) => g.step === 'why') && <span className="flag"> · rethink the why</span>}
                    </p>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
