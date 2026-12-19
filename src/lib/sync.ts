import type { AppData } from '../types';
import type { StorageLike } from './storage';
import type { EngineState } from './syncEngine';

/**
 * Pure helpers for the optional cross-device sync: configuration, bookkeeping,
 * the conflict rule and the wording of each status. Nothing here touches the
 * network or React; `syncEngine.ts` runs the rule and `state/sync.tsx` wires
 * it to the app.
 *
 * The plan itself stays in `summit-2027:data` (see storage.ts), untouched.
 * Everything sync needs to remember lives under the three keys below.
 */
export const SYNC_META_KEY = 'summit-2027:sync';
/** The copy that lost the last conflict (or was replaced by an empty synced copy), kept until exported or discarded. */
export const SYNC_BACKUP_KEY = 'summit-2027:sync:backup';
/** Where the Supabase client keeps the signed-in session (tokens only, never the password). */
export const SYNC_AUTH_KEY = 'summit-2027:sync:auth';

export const SYNC_TABLE = 'planner_state';
export const PUSH_DEBOUNCE_MS = 1500;
export const RETRY_MS = 30_000;

// ---------------------------------------------------------------- configuration

export interface SyncConfig {
  url: string;
  key: string;
}

/** Reads the two build-time settings; null (sync off, app is local-only) unless both are usable. */
export function readSyncConfig(env: Record<string, unknown>): SyncConfig | null {
  const url = typeof env.VITE_SUPABASE_URL === 'string' ? env.VITE_SUPABASE_URL.trim().replace(/\/+$/, '') : '';
  const key = typeof env.VITE_SUPABASE_PUBLISHABLE_KEY === 'string' ? env.VITE_SUPABASE_PUBLISHABLE_KEY.trim() : '';
  if (!url || !key) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }
  return { url, key };
}

/**
 * True when the address the page was opened with carries the result of an
 * emailed link (confirm sign-up, reset password) that the sync client has to read.
 */
export function urlHasAuthParams(hash: string, search: string): boolean {
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  if (fragment.has('access_token') || fragment.has('error_description') || fragment.has('error_code')) return true;
  const query = new URLSearchParams(search);
  return query.has('code') || query.has('error_description');
}

/** The message carried by a failed emailed link (expired, already used), or null. */
export function authLinkError(hash: string, search: string): string | null {
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const query = new URLSearchParams(search);
  const text = fragment.get('error_description') ?? query.get('error_description');
  if (text === null) return null;
  const clean = text.replace(/\+/g, ' ').trim().slice(0, 300);
  return clean || 'That link did not work.';
}

// ---------------------------------------------------------------- fingerprints

/** JSON with object keys in sorted order, so two equal documents always give the same text. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(rec).sort()) {
    if (rec[key] === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${canonicalJson(rec[key])}`);
  }
  return `{${parts.join(',')}}`;
}

/** A short, stable fingerprint of a document (53-bit hash plus length); used only to notice change. */
export function fingerprint(value: unknown): string {
  const text = canonicalJson(value);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `${hash.toString(36)}.${text.length.toString(36)}`;
}

/** Nothing planned yet: no goals, races or check-ins, and no birthday set. */
export function isEmptyData(data: AppData): boolean {
  return data.goals.length === 0 && data.races.length === 0 && data.checkIns.length === 0 && data.settings.birthday === null;
}

export interface Counts {
  goals: number;
  races: number;
  checkIns: number;
}

export function countsOf(data: AppData): Counts {
  return { goals: data.goals.length, races: data.races.length, checkIns: data.checkIns.length };
}

export function describeCounts(c: Counts): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  return `${n(c.goals, 'goal', 'goals')}, ${n(c.races, 'race', 'races')}, ${n(c.checkIns, 'check-in', 'check-ins')}`;
}

// ---------------------------------------------------------------- bookkeeping

export interface SyncMeta {
  v: 1;
  /** The account this bookkeeping belongs to; a different account starts again as a first sync. */
  userId: string | null;
  /** `updated_at` of the synced copy as it was when this device last matched it; null before the first sync. */
  lastSyncedRemoteUpdatedAt: string | null;
  /** Fingerprint of the plan on this device at that moment. */
  syncedFingerprint: string | null;
  /** True when this device has changes the synced copy does not have yet. */
  dirty: boolean;
  /** When the plan was last changed on this device (ISO time), if it has been since sync was added. */
  localChangedAt: string | null;
}

export function emptyMeta(): SyncMeta {
  return { v: 1, userId: null, lastSyncedRemoteUpdatedAt: null, syncedFingerprint: null, dirty: false, localChangedAt: null };
}

const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v.slice(0, 200) : null);

/** Unreadable bookkeeping is treated as none: the next sync is then handled as a first sync, which never overwrites silently. */
export function parseMeta(text: string | null): SyncMeta {
  if (text === null) return emptyMeta();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return emptyMeta();
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return emptyMeta();
  const rec = raw as Record<string, unknown>;
  if (rec.v !== 1) return emptyMeta();
  const lastSynced = strOrNull(rec.lastSyncedRemoteUpdatedAt);
  const synced = strOrNull(rec.syncedFingerprint);
  return {
    v: 1,
    userId: strOrNull(rec.userId),
    // The two travel together: without both, the device counts as never synced.
    lastSyncedRemoteUpdatedAt: lastSynced !== null && synced !== null ? lastSynced : null,
    syncedFingerprint: lastSynced !== null && synced !== null ? synced : null,
    dirty: rec.dirty === true,
    localChangedAt: strOrNull(rec.localChangedAt),
  };
}

export function readMeta(storage: StorageLike | null): SyncMeta {
  if (!storage) return emptyMeta();
  try {
    return parseMeta(storage.getItem(SYNC_META_KEY));
  } catch {
    return emptyMeta();
  }
}

export function writeMeta(storage: StorageLike | null, meta: SyncMeta): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SYNC_META_KEY, JSON.stringify(meta));
    return true;
  } catch {
    return false;
  }
}

/** Bookkeeping for `userId`: kept if it already belongs to that account, otherwise reset to "never synced". */
export function metaForUser(meta: SyncMeta, userId: string): SyncMeta {
  if (meta.userId === userId) return meta;
  return { ...emptyMeta(), userId, localChangedAt: meta.localChangedAt };
}

/** Does this device hold changes that the synced copy does not have? */
export function isDirty(meta: SyncMeta, localFingerprint: string): boolean {
  return meta.dirty || localFingerprint !== meta.syncedFingerprint;
}

/** Bookkeeping after the plan changed on this device. Returns the same object when nothing needs recording. */
export function noteLocalChange(meta: SyncMeta, localFingerprint: string, nowIso: string): SyncMeta {
  // A change that lands exactly on the synced state came from sync itself (here or in another tab).
  if (localFingerprint === meta.syncedFingerprint) return meta;
  return { ...meta, dirty: true, localChangedAt: nowIso };
}

/** Bookkeeping after this device and the synced copy were made to match. */
export function noteSynced(meta: SyncMeta, sentFingerprint: string, remoteUpdatedAt: string): SyncMeta {
  return { ...meta, lastSyncedRemoteUpdatedAt: remoteUpdatedAt, syncedFingerprint: sentFingerprint, dirty: false };
}

// ---------------------------------------------------------------- backup slot

export type BackupSource = 'device' | 'synced';
export type BackupReason = 'conflict' | 'emptied';

export interface SyncBackup {
  v: 1;
  /** When the copy was set aside (ISO time). */
  savedAt: string;
  /** Which copy this is: the one that was on this device, or the synced one. */
  source: BackupSource;
  /** 'conflict': it lost a "which version?" choice. 'emptied': an empty synced copy replaced it. */
  reason: BackupReason;
  /** When that copy was last changed, if known. */
  changedAt: string | null;
  data: AppData;
}

/** Reads the slot. `parse` is the app's own import validation, so a damaged slot is reported as empty. */
export function readBackup(
  storage: StorageLike | null,
  parse: (raw: unknown) => { ok: true; data: AppData } | { ok: false; error: string },
): SyncBackup | null {
  if (!storage) return null;
  let raw: unknown;
  try {
    const text = storage.getItem(SYNC_BACKUP_KEY);
    if (text === null) return null;
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (rec.v !== 1 || typeof rec.savedAt !== 'string') return null;
  const parsed = parse(rec.data);
  if (!parsed.ok) return null;
  return {
    v: 1,
    savedAt: rec.savedAt,
    source: rec.source === 'synced' ? 'synced' : 'device',
    reason: rec.reason === 'emptied' ? 'emptied' : 'conflict',
    changedAt: strOrNull(rec.changedAt),
    data: parsed.data,
  };
}

export function writeBackup(storage: StorageLike | null, backup: SyncBackup): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SYNC_BACKUP_KEY, JSON.stringify(backup));
    return true;
  } catch {
    return false;
  }
}

export function clearBackup(storage: StorageLike | null): void {
  try {
    storage?.removeItem(SYNC_BACKUP_KEY);
  } catch {
    // Nothing to clear.
  }
}

// ---------------------------------------------------------------- the conflict rule

export interface LocalFacts {
  /** Nothing planned on this device. */
  empty: boolean;
  /** This device has changes the synced copy has not received. */
  dirty: boolean;
  /** `updated_at` of the synced copy when this device last matched it; null if it never has (for this account). */
  lastSynced: string | null;
}

export interface RemoteFacts {
  updatedAt: string;
  schemaVersion: number;
  /** The synced copy passed the same validation as an imported backup. Ignored when the schema is too new. */
  valid: boolean;
  /** The synced copy holds nothing (only meaningful when valid). */
  empty: boolean;
  /** The synced copy and this device hold the same plan (only meaningful when valid). */
  sameAsLocal: boolean;
}

export type Decision =
  /** Nothing to do. */
  | { action: 'none' }
  /** Upload this device's plan. */
  | { action: 'push' }
  /** Replace this device's plan with the synced copy. */
  | { action: 'pull' }
  /** Both sides already hold the same plan: only record that they match. */
  | { action: 'adopt' }
  /** Both sides hold different plans and neither may be overwritten without asking. */
  | { action: 'conflict'; reason: 'first-sync' | 'both-changed' }
  /** The synced copy cannot be used; nothing is overwritten on either side. */
  | { action: 'refuse'; reason: 'schema-too-new' | 'remote-invalid' };

/**
 * The whole sync rule, as a pure function of what is known about each side.
 * `remote` is null when the account has no synced copy.
 *
 * Whether the synced copy changed is judged by `updated_at !== lastSynced`
 * (both are the server's own timestamps), never by comparing device clocks.
 */
export function decideSync(local: LocalFacts, remote: RemoteFacts | null, supportedSchema: number): Decision {
  if (remote === null) {
    // No synced copy: upload, unless there is nothing to upload. (If this device synced before,
    // the copy was deleted elsewhere; the device is still signed in to sync, so it uploads again.)
    return local.empty && local.lastSynced === null ? { action: 'none' } : { action: 'push' };
  }
  // A copy written by a newer app is never read and never overwritten.
  if (remote.schemaVersion > supportedSchema) return { action: 'refuse', reason: 'schema-too-new' };
  if (!remote.valid) return { action: 'refuse', reason: 'remote-invalid' };

  if (local.lastSynced === null) {
    // First sync on this device for this account.
    if (remote.sameAsLocal) return { action: 'adopt' };
    if (local.empty) return { action: 'pull' };
    if (remote.empty) return { action: 'push' };
    return { action: 'conflict', reason: 'first-sync' };
  }

  const remoteChanged = remote.updatedAt !== local.lastSynced;
  if (!remoteChanged) return local.dirty ? { action: 'push' } : { action: 'none' };
  if (!local.dirty) return { action: 'pull' };
  return remote.sameAsLocal ? { action: 'adopt' } : { action: 'conflict', reason: 'both-changed' };
}

// ---------------------------------------------------------------- failures and status

export type FailureKind =
  /** The request never reached the service (offline, DNS, blocked). */
  | 'network'
  /** The session was rejected (expired or signed out elsewhere). */
  | 'auth'
  /** The service refused the row (row-level security). */
  | 'permission'
  | 'other';

export interface SyncFailure {
  kind: FailureKind;
  message: string;
}

/** Sorts an error from the sync service into a kind the UI can explain. */
export function classifyError(error: { message?: unknown; code?: unknown; status?: unknown } | null | undefined): SyncFailure {
  const message = typeof error?.message === 'string' ? error.message.slice(0, 300) : '';
  const code = typeof error?.code === 'string' ? error.code : '';
  const status = typeof error?.status === 'number' ? error.status : 0;
  if (code === '42501' || status === 403 || /row-level security/i.test(message)) {
    return { kind: 'permission', message: 'The sync service refused the change (permission denied).' };
  }
  if (code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303' || status === 401 || /jwt/i.test(message)) {
    return { kind: 'auth', message: 'Your sign-in has expired. Sign in again to keep syncing.' };
  }
  if (!code && status === 0 && (message === '' || /fetch|network|load failed|timed? ?out|abort/i.test(message))) {
    return { kind: 'network', message: 'The sync service could not be reached.' };
  }
  if (status === 413 || /too large|payload/i.test(message)) {
    return { kind: 'other', message: 'The plan is too large for the sync service to accept.' };
  }
  return { kind: 'other', message: message ? `The sync service reported a problem: ${message}` : 'The sync service reported a problem.' };
}

export type SyncStatus = 'local' | 'synced' | 'syncing' | 'offline' | 'error' | 'conflict';

/** The words shown in the header chip. */
export const STATUS_LABEL: Record<SyncStatus, string> = {
  local: 'Local only',
  synced: 'Synced',
  syncing: 'Syncing…',
  offline: 'Offline, saved on this device',
  error: 'Sync error',
  conflict: 'Sync paused: choose a version',
};

/** Turns an error from the sign-in service into a sentence for the form. Never includes what was typed. */
export function authMessage(error: { message?: unknown; status?: unknown; code?: unknown; name?: unknown } | null | undefined): string {
  const message = typeof error?.message === 'string' ? error.message : '';
  const code = typeof error?.code === 'string' ? error.code : '';
  const status = typeof error?.status === 'number' ? error.status : undefined;
  const name = typeof error?.name === 'string' ? error.name : '';
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) return 'That email and password do not match an account.';
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
    return 'This email address has not been confirmed yet. Open the link in the confirmation email, then sign in.';
  }
  if (status === 429 || /rate limit/i.test(message) || code.includes('rate_limit')) return 'Too many attempts. Wait a minute, then try again.';
  if (name === 'AuthRetryableFetchError' || status === 0 || /failed to fetch|networkerror|load failed/i.test(message)) {
    return 'The sync service could not be reached. Check your connection and try again.';
  }
  if (code === 'weak_password' || /password should/i.test(message)) return message || 'Choose a stronger password.';
  if (code === 'same_password') return 'The new password must be different from the old one.';
  return message ? message.slice(0, 300) : 'Something went wrong. Try again.';
}

/** The one status the header chip shows, from everything known about sync right now. */
export function statusOf(input: {
  /** The app was built with the sync settings. */
  configured: boolean;
  signedIn: boolean;
  /** A saved session is still being restored at start-up. */
  restoring: boolean;
  /** The sync library could not be loaded (offline before it was ever cached). */
  loadFailed: boolean;
  engine: EngineState | null;
}): SyncStatus {
  if (!input.configured) return 'local';
  if (!input.signedIn) {
    if (!input.restoring) return 'local';
    return input.loadFailed ? 'offline' : 'syncing';
  }
  const engine = input.engine;
  if (!engine) return 'syncing';
  if (engine.phase === 'conflict') return 'conflict';
  if (engine.phase === 'offline') return 'offline';
  if (engine.phase === 'error') return 'error';
  if (engine.phase === 'syncing' || engine.pending) return 'syncing';
  return 'synced';
}
