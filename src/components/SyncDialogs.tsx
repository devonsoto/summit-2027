import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { describeCounts } from '../lib/sync';
import type { ConflictReason } from '../lib/sync';
import type { ConflictSide } from '../lib/syncEngine';
import { useSync } from '../state/sync';
import { Modal } from './Modal';
import { MIN_PASSWORD, formatWhen } from './SyncSettings';
import '../sync.css';

function Side({ title, when, side }: { title: string; when: string; side: ConflictSide | null }) {
  return (
    <div className="sync-side">
      <h3>{title}</h3>
      {side ? (
        <dl>
          <div>
            <dt>{when}</dt>
            <dd>{side.changedAt ? formatWhen(side.changedAt) : 'Before sync was set up on this device'}</dd>
          </div>
          <div>
            <dt>Contains</dt>
            <dd>{describeCounts(side.counts)}</dd>
          </div>
        </dl>
      ) : (
        <p className="small">This account has no synced copy yet.</p>
      )}
    </div>
  );
}

const EXPLANATION: Record<ConflictReason, string> = {
  'first-sync': 'This device already has a plan, and so does your account, and they are not the same. Nothing has been changed yet.',
  'both-changed': 'Your plan was changed on this device and on another device since they last synced. Nothing has been overwritten.',
  'device-differs': 'The plan on this device is not the one that was last synced, and this device has no record of you changing it here. Nothing has been changed; choose which one is right.',
  'local-unreadable': 'The plan saved on this device could not be read, or was missing, when the app started, and you have made a plan here since. It is different from your synced copy. Nothing has been changed yet.',
  'other-account': 'The plan on this device was synced by a different account. Nothing has been uploaded to this account and nothing here has been changed.',
};

/** Asked whenever both sides hold different plans. Nothing is overwritten until a button is pressed. */
function ConflictDialog() {
  const { conflict, closeConflict, resolveConflict, detail } = useSync();
  const [busy, setBusy] = useState<'device' | 'synced' | 'sign-out' | null>(null);
  if (!conflict) return null;
  const otherAccount = conflict.reason === 'other-account';

  const choose = async (keep: 'device' | 'synced' | 'sign-out') => {
    if (busy) return;
    setBusy(keep);
    await resolveConflict(keep);
    setBusy(null);
  };

  return (
    <Modal
      title={otherAccount ? 'This device has a plan from another account' : 'Which version do you want to keep?'}
      eyebrow="Sync"
      onClose={closeConflict}
      footer={
        <>
          <button type="button" className="button" onClick={closeConflict} disabled={busy !== null}>Decide later</button>
          {otherAccount && (
            <button type="button" className="button" onClick={() => void choose('sign-out')} disabled={busy !== null}>
              {busy === 'sign-out' ? 'Signing out…' : 'Keep this device local and sign out'}
            </button>
          )}
          <button type="button" className="button" onClick={() => void choose('synced')} disabled={busy !== null}>
            {busy === 'synced' ? 'Switching…' : otherAccount ? 'Start from this account’s synced copy' : 'Use the synced version'}
          </button>
          <button type="button" className="button button-primary" onClick={() => void choose('device')} disabled={busy !== null}>
            {busy === 'device' ? 'Uploading…' : otherAccount ? 'Upload it to this account' : 'Keep this device’s version'}
          </button>
        </>
      }
    >
      {/* Focusable, so the text can be scrolled from the keyboard when the dialog is shorter than its content. */}
      <div className="confirm-text sync-conflict-text" tabIndex={0} role="group" aria-label="The two versions">
        <p>{EXPLANATION[conflict.reason]}</p>
        <div className="sync-sides">
          <Side title="This device" when="Last changed here (this device’s clock)" side={conflict.device} />
          <Side title="Synced copy" when="Last uploaded (server’s clock)" side={conflict.synced} />
        </div>
        <p className="small">
          {otherAccount && conflict.synced === null
            ? 'If you start from this account’s synced copy, this device starts empty and the plan that is here now is kept as a backup. '
            : 'The version you do not choose is kept as a backup on this device. '}
          Backups are listed in Settings, under “Sync across devices”, where you can download them.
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
