import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { serialise } from '../lib/storage';
import { MAX_BACKUPS, countsOf, describeCounts } from '../lib/sync';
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

const SOURCE_WORDS = { device: 'The plan that was on this device', synced: 'The synced copy' } as const;
const REASON_WORDS = {
  conflict: 'set aside when you chose the other version',
  emptied: 'set aside before an empty synced copy replaced it',
  account: 'set aside when you signed in with a different account',
  unrelated: 'set aside before a synced copy with none of the same goals or races replaced it',
} as const;

function download(text: string, filename: string, type: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

/** Every copy sync has set aside. Nothing leaves this list unless the user deletes it here. */
function Backups() {
  const { backups, unreadBackups, deleteBackup, markBackupExported } = useSync();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const pending = backups.find((b) => b.id === confirmId);
  const pendingUnread = unreadBackups.find((b) => b.id === confirmId);
  const total = backups.length + unreadBackups.length;
  if (total === 0) return message ? <p role="status" className="small">{message}</p> : null;

  const exportRaw = (id: string) => {
    const entry = unreadBackups.find((b) => b.id === id);
    if (!entry) return;
    const stamp = (entry.savedAt ?? 'unknown').replace(/[^0-9]/g, '').slice(0, 14) || 'unknown';
    setMessage(
      download(JSON.stringify(entry.raw, null, 2), `summit-2027-sync-backup-raw-${stamp}.json`, 'application/json')
        ? 'Downloaded exactly as it was stored. A newer version of the app can read it.'
        : 'The backup could not be downloaded in this browser.',
    );
  };

  const exportBackup = (id: string) => {
    const backup = backups.find((b) => b.id === id);
    if (!backup) return;
    const stamp = backup.savedAt.replace(/[^0-9]/g, '').slice(0, 14);
    if (download(serialise(backup.data), `summit-2027-sync-backup-${stamp}.json`, 'application/json')) {
      markBackupExported(id);
      setMessage('Backup downloaded. To bring it back, use Restore from backup.');
    } else {
      setMessage('The backup could not be downloaded in this browser.');
    }
  };

  return (
    <div className="callout sync-backup">
      <p>
        <strong>{total === 1 ? 'A backup is being kept.' : `${total} backups are being kept.`}</strong>{' '}
        Whenever sync replaces a plan with a different one, the plan it replaced is kept here on this device.
        Up to {MAX_BACKUPS} are kept. A backup you have not downloaded is never removed unless you delete it; when the list is full,
        the oldest one you have already downloaded makes room for a new one.
      </p>
      <ul className="sync-backups">
        {[...backups].reverse().map((backup) => (
          <li key={backup.id}>
            <p>
              <strong>{formatWhen(backup.savedAt)}</strong> · {describeCounts(countsOf(backup.data))}
              <span className="small muted">
                {SOURCE_WORDS[backup.source]}, {REASON_WORDS[backup.reason]}.{backup.exported ? ' Downloaded.' : ' Not downloaded yet.'}
              </span>
            </p>
            <div className="button-row">
              <button type="button" className="button" onClick={() => exportBackup(backup.id)} aria-label={`Download the backup from ${formatWhen(backup.savedAt)}`}>
                <IconDownload /> Download
              </button>
              <button type="button" className="button button-danger-quiet" onClick={() => setConfirmId(backup.id)} aria-label={`Delete the backup from ${formatWhen(backup.savedAt)}`}>
                <IconTrash /> Delete
              </button>
            </div>
          </li>
        ))}
        {unreadBackups.map((entry) => (
          <li key={entry.id}>
            <p>
              <strong>{entry.savedAt ? formatWhen(entry.savedAt) : 'Date not readable'}</strong> · saved by a newer version of the app
              <span className="small muted">This version cannot read it, so it is kept exactly as it is. Update the app to use it, or download it as stored.</span>
            </p>
            <div className="button-row">
              <button type="button" className="button" onClick={() => exportRaw(entry.id)} aria-label={`Download the unreadable backup from ${entry.savedAt ? formatWhen(entry.savedAt) : 'an unknown date'} as stored`}>
                <IconDownload /> Download as stored
              </button>
              <button type="button" className="button button-danger-quiet" onClick={() => setConfirmId(entry.id)} aria-label={`Delete the unreadable backup from ${entry.savedAt ? formatWhen(entry.savedAt) : 'an unknown date'}`}>
                <IconTrash /> Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
      <p role="status" className="small">{message}</p>
      {pendingUnread && (
        <ConfirmDialog
          title="Delete this backup?"
          confirmLabel="Delete backup"
          danger
          onCancel={() => setConfirmId(null)}
          onConfirm={() => {
            deleteBackup(pendingUnread.id);
            setConfirmId(null);
            setMessage('The backup was deleted.');
          }}
        >
          <p>
            This removes a backup that was saved by a newer version of the app. This version cannot show what is in it.
            Download it first if you might want it. Your current plan is not affected. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
      {pending && (
        <ConfirmDialog
          title="Delete this backup?"
          confirmLabel="Delete backup"
          danger
          onCancel={() => setConfirmId(null)}
          onConfirm={() => {
            deleteBackup(pending.id);
            setConfirmId(null);
            setMessage('The backup was deleted.');
          }}
        >
          <p>
            This removes the copy set aside on {formatWhen(pending.savedAt)} ({describeCounts(countsOf(pending.data))}) from this device.
            {pending.exported ? ' You have downloaded it.' : ' It has not been downloaded.'} Your current plan is not affected. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** Shown instead of everything else while the stored plan is unreadable: sync does nothing until the user says so. */
function Hold() {
  const { unreadablePlan, resumeSync, user, hold } = useSync();
  const { today } = useStore();
  const [message, setMessage] = useState<string | null>(null);
  const raw = unreadablePlan();
  return (
    <div className="callout callout-warm">
      <p>
        <strong>Sync is paused.</strong>{' '}
        {hold === 'missing'
          ? 'This device had a synced plan, but the plan saved here was missing when the app started, so the app opened empty.'
          : 'The plan saved on this device could not be read when the app started, so the app opened empty.'}
        Sync has not uploaded or downloaded anything, so that an empty plan cannot replace your synced copy.
      </p>
      <p>
        When you resume, this device takes the synced copy if it is still empty. If you have added things here in the meantime, you will be asked which version to keep.
        {user ? '' : ' Sign in to bring the synced copy back.'}
      </p>
      <div className="button-row">
        {raw !== null && (
          <button
            type="button" className="button"
            onClick={() => setMessage(download(raw, `summit-2027-unreadable-${today}.txt`, 'text/plain') ? 'Downloaded the unreadable data as it was stored.' : 'The data could not be downloaded in this browser.')}
          >
            <IconDownload /> Download the unreadable data
          </button>
        )}
        <button type="button" className="button button-primary" onClick={resumeSync}>Resume sync</button>
      </div>
      <p role="status" className="small">{message}</p>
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
      {sync.detail && sync.hold === null && <p role="alert" className={sync.status === 'offline' ? 'small' : 'error'}>{sync.detail}</p>}
      {sync.status === 'offline' && <p className="help">Changes are saved on this device and will be sent when the connection is back.</p>}
      {sync.conflict && (
        <div className="callout callout-warm">
          <p>This device and the synced copy hold different versions of your plan. Sync is paused until you choose one.</p>
          <div><button type="button" className="button button-primary" onClick={sync.openConflict}>Choose a version</button></div>
        </div>
      )}

      <div className="button-row">
        <button type="button" className="button" onClick={sync.syncNow} disabled={busy || sync.conflict !== null || sync.hold !== null}>Sync now</button>
        <button type="button" className="button" onClick={() => void act(sync.signOut)} disabled={busy}>Sign out</button>
        <button type="button" className="button button-danger-quiet" onClick={() => setConfirmDelete(true)} disabled={busy || sync.hold !== null}>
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
          <p>Your other devices keep their own plans too: the next time each one syncs it sees that the synced copy is gone, turns sync off and signs out, without uploading anything. Signing in again on any device starts a new synced copy from that device. Your account itself is not deleted.</p>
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
          <p>Sync is not set up for this copy of the app, so your plan stays in this browser only, exactly as before. Use Download backup and Restore from backup below to move it between devices.</p>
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
          {sync.notice && (
            <div className="callout callout-warm" role="status">
              <p>{sync.notice}</p>
              <div><button type="button" className="button" onClick={sync.dismissNotice}>OK</button></div>
            </div>
          )}
          {sync.hold !== null && <Hold />}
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
          <Backups />
        </>
      )}
    </div>
  );
}
