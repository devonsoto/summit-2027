import { principlesByEra } from '../lib/principles';
import { SPORT_PRINCIPLES } from '../data/sportPsych';
import { PrincipleCard } from './PrinciplePanel';
import { AthleteDisclaimer, SafetyNote, SportPrincipleCard } from './SportPsych';

const GROUPS = [
  { era: 'historical', title: 'Historical', id: 'research-historical' },
  { era: 'living', title: 'Living', id: 'research-living' },
] as const;

export function ResearchView() {
  return (
    <section aria-labelledby="research-h">
      <div className="view-head">
        <div>
          <h2 id="research-h">The research</h2>
          <p className="muted">
            The ideas this app is built on, each with its source and a note on how well it is supported. They are grouped by whether the thinker is historical or still living.
          </p>
        </div>
      </div>
      {GROUPS.map((group) => {
        const principles = principlesByEra(group.era);
        return (
          <section key={group.era} aria-labelledby={group.id} className="research-group">
            <h3 id={group.id}>
              {group.title} <span className="count">{principles.length}</span>
            </h3>
            {principles.length === 0 ? (
              <p className="muted">Nothing listed here yet.</p>
            ) : (
              <div className="research-grid">
                {principles.map((p) => (
                  <PrincipleCard key={p.id} principle={p} />
                ))}
              </div>
            )}
          </section>
        );
      })}

      <section aria-labelledby="research-sport" className="research-group">
        <h3 id="research-sport">
          Sport psychology <span className="count">{SPORT_PRINCIPLES.length}</span>
        </h3>
        <p className="muted">
          Techniques for the mental side of racing. They are what the guidance inside each race’s mental plan is drawn from. Where an athlete is mentioned, the example sits under the study of the same technique.
        </p>
        {SPORT_PRINCIPLES.some((p) => p.moments.includes('when-it-hurts')) && <SafetyNote />}
        {SPORT_PRINCIPLES.some((p) => p.examples.length > 0) && <AthleteDisclaimer />}
        {SPORT_PRINCIPLES.length === 0 ? (
          <p className="muted">Nothing listed here yet.</p>
        ) : (
          <div className="research-grid">
            {SPORT_PRINCIPLES.map((p) => (
              <SportPrincipleCard key={p.id} principle={p} />
            ))}
          </div>
        )}
      </section>
    </section>
  );
}
