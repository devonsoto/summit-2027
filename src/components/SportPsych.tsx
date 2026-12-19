import { ATHLETE_DISCLAIMER } from '../data/sportPsych';
import type { AthleteExample, RaceMoment, SportPrinciple } from '../data/sportPsych';
import { safeUrl } from '../lib/principles';
import { momentHasExamples, sportPrinciplesFor } from '../lib/sportPsych';

/** How an example reached us. A label for the reader, so an anecdote is never mistaken for a quotation. */
const KIND_LABEL: Record<AthleteExample['kind'], string> = {
  'own-words': 'From the athlete’s own account, paraphrased',
  reported: 'Reported by others, paraphrased',
};

function Example({ example }: { example: AthleteExample }) {
  const url = safeUrl(example.url);
  return (
    <li className="athlete">
      <p>
        <strong>{example.athlete}</strong> <span className="muted">({example.sport})</span>: {example.note}
      </p>
      <p className="athlete-source">
        <span className="tag">{KIND_LABEL[example.kind]}</span>{' '}
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer">
            {example.sourceTitle}
            <span className="visually-hidden"> (opens in a new tab)</span>
          </a>
        ) : (
          example.sourceTitle
        )}
        {example.sourceDate && <span className="muted"> · {example.sourceDate}</span>}
      </p>
    </li>
  );
}

/**
 * One sport-psychology entry, rendered entirely from the data file. Athlete
 * examples sit directly under the study and its evidence note, so each anecdote
 * is read next to the research on the same technique.
 */
export function SportPrincipleCard({ principle, compact = false }: { principle: SportPrinciple; compact?: boolean }) {
  const url = safeUrl(principle.url);
  const Heading = compact ? 'h3' : 'h4';
  return (
    <article className={compact ? 'principle principle-compact' : 'principle'}>
      <Heading className="principle-name">{principle.name}</Heading>
      <p>{principle.summary}</p>
      <p>
        <strong>How to do it:</strong> {principle.howTo}
      </p>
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
      {principle.examples.length > 0 && (
        <div className="athletes">
          <p className="eyebrow">What it looks like in practice</p>
          <ul>
            {principle.examples.map((example) => (
              <Example key={`${example.athlete}-${example.url}`} example={example} />
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

export function AthleteDisclaimer() {
  return <p className="callout disclaimer">{ATHLETE_DISCLAIMER}</p>;
}

/**
 * Fixed safety wording for anything about pushing through discomfort. It is the
 * app's own notice, not a research claim, so it is written here and not in the data file.
 */
export function SafetyNote() {
  return (
    <p className="callout callout-warm safety" role="note">
      This is for the ordinary discomfort of hard effort. Sharp or worsening pain, chest pain, dizziness, confusion or feeling faint are reasons to stop and get help. This app does not give medical advice.
    </p>
  );
}

/** Collapsible guidance for one moment of a race: the research first, any athlete example beneath it. */
export function MomentGuidance({ moment, label }: { moment: RaceMoment; label: string }) {
  const principles = sportPrinciplesFor(moment);
  if (principles.length === 0) return null;
  return (
    <details className="why">
      <summary>
        What helps here
        <span className="muted"> · {principles.length === 1 ? '1 technique' : `${principles.length} techniques`} for {label.toLowerCase()}</span>
      </summary>
      {moment === 'when-it-hurts' && <SafetyNote />}
      {momentHasExamples(moment) && <AthleteDisclaimer />}
      <div className="why-list">
        {principles.map((p) => (
          <SportPrincipleCard key={p.id} principle={p} compact />
        ))}
      </div>
    </details>
  );
}
