import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { serialise } from '../lib/storage';
import { describeCounts, countsOf } from '../lib/sync';
import { useStore } from '../state/store';
import { useSync } from '../state/sync';
import type { Outcome } from '../state/sync';
import { IconDownload, IconTrash } from './Icons';
import { ConfirmDialog } from './Modal';
import '../sync.css';

type Mode = 'sign-in' | 'sign-up' | 'forgot';
export const MIN_PASSWORD = 8;

/** A time on this device, e.g. "18 Dec 2026, 14:05"; "not recorded" when unknown. */
export function formatWhen(iso: string | null): string {
  if (!iso) return 'not recorded';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'not recorded';
  try {
    return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return date.toLocaleString();
  }
}

function AccountForm() {
  const sync = useSync();
  const [mode, setMode] = useState<Mode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Outcome | null>(null);
  const emailId = useId();
  const passwordId = useId();
  const helpId = useId();

  const choose = (next: Mode) => {
    setMode(next);
    setPassword('');
    setResult(null);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const address = email.trim();
    if (!address) return;
    if (mode === 'sign-up' && password.length < MIN_PASSWORD) {
      setResult({ ok: false, error: `Choose a password of at least ${MIN_PASSWORD} characters.` });
      return;
    }
    setBusy(true);
    setResult(null);
    const outcome =
      mode === 'sign-in' ? await sync.signIn(address, password)
      : mode === 'sign-up' ? await sync.signUp(address, password)
      : await sync.sendPasswordReset(address);
    // The password is only ever held in this field, and is cleared as soon as it has been used.
    setPassword('');
    setBusy(false);
    setResult(outcome);
    if (outcome.ok && mode === 'sign-up') setMode('sign-in');
  };

  return (
    <form className="stack sync-form" onSubmit={(e) => void submit(e)}>
      <div className="segmented" role="group" aria-label="What would you like to do?">
        <button type="button" aria-pressed={mode === 'sign-in'} onClick={() => choose('sign-in')}>Sign in</button>
        <button type="button" aria-pressed={mode === 'sign-up'} onClick={() => choose('sign-up')}>Create account</button>
        <button type="button" aria-pressed={mode === 'forgot'} onClick={() => choose('forgot')}>Forgot password</button>
      </div>

      <div className="field">
        <label htmlFor={emailId}>Email</label>
        <input
          id={emailId} name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
          required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} onFocus={sync.prepare}
        />
      </div>

      {mode !== 'forgot' && (
        <div className="field">
          <label htmlFor={passwordId}>Password</label>
          <input
            id={passwordId} name="password" type="password"
            autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
            required minLength={mode === 'sign-up' ? MIN_PASSWORD : undefined} maxLength={72}
            aria-describedby={mode === 'sign-up' ? helpId : undefined}
            value={password} onChange={(e) => setPassword(e.target.value)}
          />
          {mode === 'sign-up' && <p id={helpId} className="help">At least {MIN_PASSWORD} characters. Your password manager can suggest one.</p>}
        </div>
      )}

      {mode === 'sign-up' && (
        <p className="help">You will get an email with a confirmation link. Open it, then come back and sign in.</p>
      )}
      {mode === 'forgot' && (
        <p className="help">You will get an email with a link. It opens this app and asks for a new password.</p>
      )}

      <div className="button-row">
        <button type="submit" className="button button-primary" disabled={busy}>
          {busy ? 'One moment…' : mode === 'sign-in' ? 'Sign in' : mode === 'sign-up' ? 'Create account' : 'Send reset link'}
        </button>
      </div>

      <p role="status" className="small">{result?.ok ? result.message : null}</p>
      {result && !result.ok && <p role="alert" className="error">{result.error}</p>}
    </form>
  );
}

function BackupSlot() {
  const { backup, discardBackup } = useSync();
  const { today } = useStore();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!backup) return message ? <p role="status" className="small">{message}</p> : null;

  const what = backup.source === 'synced' ? 'the synced version' : "this device's version";
  const why = backup.reason === 'emptied' ? 'before an empty synced copy replaced it' : 'when you chose the other one';

  const exportBackup = () => {
    try {
      const blob = new Blob([serialise(backup.data)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `summit-2027-sync-backup-${today}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage('Backup downloaded. To bring it back, use Import JSON.');
    } catch {
      setMessage('The backup could not be downloaded in this browser.');
    }
  };

  return (
    <div className="callout sync-backup">
      <p>
        <strong>A backup is being kept.</strong> It is {what}, set aside on {formatWhen(backup.savedAt)} {why}: {describeCounts(countsOf(backup.data))}.
        It stays on this device until you discard it, or until another one takes its place.
      </p>
      <div className="button-row">
        <button type="button" className="button" onClick={exportBackup}><IconDownload /> Export this backup</button>
        <button type="button" className="button button-danger-quiet" onClick={() => setConfirmDiscard(true)}><IconTrash /> Discard</button>
      </div>
      <p role="status" className="small">{message}</p>
      {confirmDiscard && (
        <ConfirmDialog
          title="Discard this backup?"
          confirmLabel="Discard backup"
          danger
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            discardBackup();
            setConfirmDiscard(false);
            setMessage('The backup was discarded.');
          }}
        >
          <p>This removes the set-aside copy ({describeCounts(countsOf(backup.data))}) from this device. Your current plan is not affected. This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function Account({ onDone }: { onDone: (message: string) => void }) {
  const sync = useSync();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (work: () => Promise<Outcome>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const outcome = await work();
    setBusy(false);
    // On success this panel is replaced by the sign-in form; the card shows the message above it.
    if (outcome.ok) onDone(outcome.message);
    else setError(outcome.error);
  };

  return (
    <div className="stack">
      <p>
        Signed in as <strong className="sync-email">{sync.user?.email || 'your account'}</strong>.
      </p>
      <dl className="sync-facts">
        <div>
          <dt>Status</dt>
          <dd className={`sync-state sync-state-${sync.status}`}>{sync.label}</dd>
        </div>
        <div>
          <dt>Last checked</dt>
          <dd>{sync.lastCheckedAt ? formatWhen(sync.lastCheckedAt) : 'not yet'}</dd>
        </div>
      </dl>
      {sync.detail && <p role="alert" className={sync.status === 'offline' ? 'small' : 'error'}>{sync.detail}</p>}
      {sync.status === 'offline' && <p className="help">Changes are saved on this device and will be sent when the connection is back.</p>}
      {sync.conflict && (
        <div className="callout callout-warm">
          <p>This device and the synced copy hold different versions of your plan. Sync is paused until you choose one.</p>
          <div><button type="button" className="button button-primary" onClick={sync.openConflict}>Choose a version</button></div>
        </div>
      )}

      <div className="button-row">
        <button type="button" className="button" onClick={sync.syncNow} disabled={busy || sync.conflict !== null}>Sync now</button>
        <button type="button" className="button" onClick={() => void act(sync.signOut)} disabled={busy}>Sign out</button>
        <button type="button" className="button button-danger-quiet" onClick={() => setConfirmDelete(true)} disabled={busy}>
          <IconTrash /> Delete synced copy
        </button>
      </div>
      <p className="help">Signing out leaves your plan on this device; it just stops syncing from here.</p>
      {error && <p role="alert" className="error">{error}</p>}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete the synced copy?"
          confirmLabel="Delete synced copy"
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            void act(sync.deleteSyncedCopy);
          }}
        >
          <p>This deletes the copy of your plan kept in your account and signs this device out. <strong>Your plan stays on this device.</strong></p>
          <p>Any other device that is still signed in keeps its own copy and will upload it again the next time it syncs, so sign out there too if you want nothing stored. Your account itself is not deleted.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** The "Sync across devices" card in Settings. */
export function SyncSettings() {
  const sync = useSync();
  // What the last account action said (e.g. "Signed out. Your plan is still on this device…").
  const [note, setNote] = useState<string | null>(null);
  const restoring = !sync.user && sync.status === 'syncing';
  return (
    <div className="card stack sync-card" id="sync-settings">
      <h3>Sync across devices</h3>
      {!sync.configured ? (
        <>
          <p>Sync is not set up for this copy of the app, so your plan stays in this browser only, exactly as before. Use Export JSON and Import JSON below to move it between devices.</p>
          <p className="small muted">
            To turn sync on, the site has to be built with two settings, <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> (see the README).
          </p>
        </>
      ) : (
        <>
          <p>
            Optional. Sign in to keep a copy of your plan in your account, so your phone and your computer stay in step.
            Your plan is always saved on this device first, so the app keeps working offline.
          </p>
          {sync.user ? (
            <Account onDone={setNote} />
          ) : restoring ? (
            <p role="status" className="small">Checking your saved sign-in…</p>
          ) : (
            <>
              {note && <p role="status" className="callout">{note}</p>}
              {sync.detail && <p role="status" className="small">{sync.detail}</p>}
              <AccountForm />
            </>
          )}
          <BackupSlot />
        </>
      )}
    </div>
  );
}
