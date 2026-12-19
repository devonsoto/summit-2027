import { principlesByEra } from '../lib/principles';
import { PrincipleCard } from './PrinciplePanel';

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
    </section>
  );
}
