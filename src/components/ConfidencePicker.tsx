import { CONFIDENCE_FLOOR } from '../lib/goals';

const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/**
 * Confidence from 1 to 10 as a row of radio buttons. Nothing is selected until
 * one is chosen, so "not rated" looks not rated. Native radios give arrow-key
 * movement and one tab stop for free.
 */
export function ConfidencePicker({ name, value, onChange }: { name: string; value: number | null; onChange: (value: number) => void }) {
  return (
    <fieldset className="confidence">
      <legend>
        Confidence: <strong>{value === null ? 'not rated yet' : `${value} out of 10`}</strong>
      </legend>
      <div className="confidence-row">
        {LEVELS.map((level) => (
          <label key={level} className={level === CONFIDENCE_FLOOR ? 'confidence-option is-floor' : 'confidence-option'}>
            <input type="radio" name={name} value={level} checked={value === level} onChange={() => onChange(level)} />
            <span>{level}</span>
          </label>
        ))}
      </div>
      <p className="help">1 is “no chance”, 10 is “certain”. {CONFIDENCE_FLOOR} or more is a good place to start from.</p>
    </fieldset>
  );
}
