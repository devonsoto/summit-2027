import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { describeCounts } from '../lib/sync';
import type { ConflictSide } from '../lib/syncEngine';
import { useSync } from '../state/sync';
import { Modal } from './Modal';
import { MIN_PASSWORD, formatWhen } from './SyncSettings';
import '../sync.css';

function Side({ title, side }: { title: string; side: ConflictSide }) {
  return (
    <div className="sync-side">
      <h3>{title}</h3>
      <dl>
        <div>
          <dt>Last changed</dt>
          <dd>{formatWhen(side.changedAt)}</dd>
        </div>
        <div>
          <dt>Contains</dt>
          <dd>{describeCounts(side.counts)}</dd>
        </div>
      </dl>
    </div>
  );
}

/** Asked whenever both sides hold different plans. Nothing is overwritten until a button is pressed. */
function ConflictDialog() {
  const { conflict, closeConflict, resolveConflict, detail } = useSync();
  const [busy, setBusy] = useState<'device' | 'synced' | null>(null);
  if (!conflict) return null;

  const choose = async (keep: 'device' | 'synced') => {
    if (busy) return;
    setBusy(keep);
    await resolveConflict(keep);
    setBusy(null);
  };

  return (
    <Modal
      title="Which version do you want to keep?"
      eyebrow="Sync"
      onClose={closeConflict}
      footer={
        <>
          <button type="button" className="button" onClick={closeConflict} disabled={busy !== null}>Decide later</button>
          <button type="button" className="button" onClick={() => void choose('synced')} disabled={busy !== null}>
            {busy === 'synced' ? 'Switching…' : 'Use the synced version'}
          </button>
          <button type="button" className="button button-primary" onClick={() => void choose('device')} disabled={busy !== null}>
            {busy === 'device' ? 'Uploading…' : 'Keep this device’s version'}
          </button>
        </>
      }
    >
      <div className="confirm-text">
        <p>
          {conflict.reason === 'first-sync'
            ? 'This device already has a plan, and so does your account, and they are not the same. Nothing has been changed yet.'
            : 'Your plan was changed on this device and on another device since they last synced. Nothing has been overwritten.'}
        </p>
        <div className="sync-sides">
          <Side title="This device" side={conflict.device} />
          <Side title="Synced copy" side={conflict.synced} />
        </div>
        <p className="small">
          The version you do not choose is kept as a backup on this device. You can export it from Settings, under “Sync across devices”.
          Until you choose, sync is paused and your plan on this device stays as it is.
        </p>
        {detail && <p role="alert" className="error">{detail}</p>}
      </div>
    </Modal>
  );
}

/** Shown after a "reset password" link is opened. */
function NewPasswordDialog() {
  const { user, setNewPassword, dismissRecovery } = useSync();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const emailId = useId();
  const passwordId = useId();
  const helpId = useId();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (password.length < MIN_PASSWORD) {
      setError(`Choose a password of at least ${MIN_PASSWORD} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    const outcome = await setNewPassword(password);
    setPassword('');
    setBusy(false);
    if (outcome.ok) setDone(outcome.message);
    else setError(outcome.error);
  };

  if (done !== null) {
    // The dialog stays up (recovery is only dismissed here) so the confirmation is actually seen.
    return (
      <Modal title="Password changed" eyebrow="Sync" size="small" onClose={dismissRecovery} footer={<button type="button" className="button button-primary" onClick={dismissRecovery} autoFocus>Done</button>}>
        <div className="confirm-text">
          <p>{done}</p>
          <p>You are signed in on this device.</p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Set a new password" eyebrow="Sync" size="small" onClose={dismissRecovery}>
      <form className="stack sync-form" onSubmit={(e) => void submit(e)}>
        <p>You opened a reset link. Choose a new password for your account.</p>
        <div className="field">
          <label htmlFor={emailId}>Email</label>
          {/* Read-only, so a password manager files the new password under the right account. */}
          <input id={emailId} name="email" type="email" autoComplete="username" readOnly value={user?.email ?? ''} />
        </div>
        <div className="field">
          <label htmlFor={passwordId}>New password</label>
          <input
            id={passwordId} name="new-password" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} maxLength={72}
            aria-describedby={helpId} value={password} onChange={(e) => setPassword(e.target.value)}
          />
          <p id={helpId} className="help">At least {MIN_PASSWORD} characters.</p>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="button-row">
          <button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
          <button type="button" className="button" onClick={dismissRecovery} disabled={busy}>Not now</button>
        </div>
      </form>
    </Modal>
  );
}

/** Every dialog sync can raise by itself, mounted once beside the app (see AppExtras). */
export function SyncDialogs() {
  const { conflict, conflictOpen, recovery, user, linkError, dismissLinkError } = useSync();
  // One dialog at a time: a failed link first, then a new password, then a waiting conflict.
  if (linkError !== null) {
    return (
      <Modal title="That link did not work" eyebrow="Sync" size="small" onClose={dismissLinkError} footer={<button type="button" className="button button-primary" onClick={dismissLinkError} autoFocus>Close</button>}>
        <div className="confirm-text">
          <p>{linkError}</p>
          <p>Emailed links can be used once and expire after a while. You can ask for a new one from Settings, under “Sync across devices”.</p>
        </div>
      </Modal>
    );
  }
  if (recovery && user) return <NewPasswordDialog />;
  if (conflict && conflictOpen) return <ConflictDialog />;
  return null;
}
