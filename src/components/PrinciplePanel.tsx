import type { Principle, Step } from '../data/research';
import { principlesFor, safeUrl } from '../lib/principles';

const ERA_LABEL = { historical: 'Historical', living: 'Living' } as const;
const FIELD_LABEL = { psychology: 'Psychology', philosophy: 'Philosophy' } as const;

/** One research entry, rendered entirely from the research file. */
export function PrincipleCard({ principle, compact = false }: { principle: Principle; compact?: boolean }) {
  const url = safeUrl(principle.url);
  // Compact cards sit straight under a dialog or page title (h2); full cards sit under a group heading (h3).
  const Heading = compact ? 'h3' : 'h4';
  return (
    <article className={compact ? 'principle principle-compact' : 'principle'}>
      <p className="principle-tags">
        <span className={`tag tag-${principle.field}`}>{FIELD_LABEL[principle.field]}</span>
        <span className="tag">{ERA_LABEL[principle.era]}</span>
      </p>
      <Heading className="principle-name">{principle.name}</Heading>
      <p className="principle-thinker">
        {principle.thinker} <span className="muted">({principle.years})</span>
      </p>
      <p>{principle.summary}</p>
      <p className="principle-use">
        <strong>In this app:</strong> {principle.appUse}
      </p>
      {principle.evidenceNote && (
        <p className="principle-note">
          <strong>How strong is the evidence:</strong> {principle.evidenceNote}
        </p>
      )}
      <p className="principle-cite">
        {principle.citation}
        {url && (
          <>
            {' '}
            <a href={url} target="_blank" rel="noopener noreferrer">
              Source<span className="visually-hidden"> for {principle.name} (opens in a new tab)</span>
            </a>
          </>
        )}
      </p>
    </article>
  );
}

/** Collapsible "Why this step" panel for a step of the walkthrough. */
export function PrinciplePanel({ step, label = 'Why this step' }: { step: Step; label?: string }) {
  const principles = principlesFor(step);
  return (
    <details className="why">
      <summary>
        {label}
        <span className="muted"> · {principles.length === 1 ? '1 idea' : `${principles.length} ideas`} behind it</span>
      </summary>
      {principles.length === 0 ? (
        <p className="muted">No research notes are attached to this step yet.</p>
      ) : (
        <div className="why-list">
          {principles.map((p) => (
            <PrincipleCard key={p.id} principle={p} compact />
          ))}
        </div>
      )}
    </details>
  );
}
