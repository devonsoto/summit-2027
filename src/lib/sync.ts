import { emptyData } from '../types';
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
/** Copies set aside by sync (the side that lost a choice, or a plan an emptied synced copy replaced), kept until the user deletes them. */
export const SYNC_BACKUPS_KEY = 'summit-2027:sync:backups';
/** The single-slot key used by the first version of sync; read once and folded into the list. */
export const SYNC_BACKUP_KEY = 'summit-2027:sync:backup';
/** Where the app itself (storage.ts) keeps the raw text of a stored plan it could not read. */
export const UNREADABLE_PLAN_KEY = 'summit-2027:data:unreadable';
/** Raw text of a backup list this build could not read at all, copied here before the list is written again. */
export const BACKUPS_RECOVERY_KEY = 'summit-2027:sync:backups:unreadable';
export const PLAN_KEY = 'summit-2027:data';
/** At most this many backups are kept. A full list is never trimmed silently: see addBackup. */
export const MAX_BACKUPS = 10;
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

/** What an emailed link (confirm sign-up, reset password) carried in the address. */
export interface AuthLink {
  /** The session the link signs in with, or null when it carries none (for example an error link). */
  tokens: { access_token: string; refresh_token: string } | null;
  /** True for a "reset password" link: the app should ask for a new password once signed in. */
  recovery: boolean;
}

/** Reads the tokens of an emailed link from the address fragment; null when there are none. */
export function readAuthLink(hash: string): AuthLink | null {
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const access = fragment.get('access_token');
  const refresh = fragment.get('refresh_token');
  if (!access || !refresh) return null;
  return { tokens: { access_token: access, refresh_token: refresh }, recovery: fragment.get('type') === 'recovery' };
}

const AUTH_QUERY_KEYS = ['code', 'error', 'error_code', 'error_description'];

/**
 * The address with an emailed link's result removed, for history.replaceState, so
 * the tokens in it are not left behind in the tab's history (Back would return to them).
 * A fragment that holds auth parameters is dropped whole; other fragments and query keys stay.
 */
export function addressWithoutAuthParams(pathname: string, search: string, hash: string): string {
  const query = new URLSearchParams(search);
  for (const key of AUTH_QUERY_KEYS) query.delete(key);
  const rest = query.toString();
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const authFragment = ['access_token', 'refresh_token', 'error', 'error_code', 'error_description'].some((key) => fragment.has(key));
  const keptHash = authFragment ? '' : hash;
  return `${pathname}${rest ? `?${rest}` : ''}${keptHash}`;
}

/**
 * A sentence for an emailed link that did not work, or null when the address carries no error.
 * The wording is chosen here from the error code; text from the address itself is never shown.
 */
export function authLinkError(hash: string, search: string): string | null {
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const query = new URLSearchParams(search);
  const has = (key: string) => fragment.has(key) || query.has(key);
  if (!has('error_description') && !has('error_code') && !has('error')) return null;
  const code = fragment.get('error_code') ?? query.get('error_code') ?? '';
  if (code === 'otp_expired') return 'That link has expired or has already been used.';
  if (code === 'access_denied' || code === 'otp_disabled') return 'That link was not accepted.';
  return 'That link did not work.';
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

/**
 * Fingerprints ignore a plan's schema number: plans with the same content
 * match whatever version they are labelled, so a schema bump that changes no
 * data (2 -> 3) is not mistaken for an edit and does not raise a conflict.
 * The number is pinned to 2, not dropped, so fingerprints saved by schema-2
 * builds still match.
 */
const FINGERPRINT_SCHEMA = 2;

/** A short, stable fingerprint of a document (53-bit hash plus length); used only to notice change. */
export function fingerprint(value: unknown): string {
  const pinned = value !== null && typeof value === 'object' && !Array.isArray(value) && 'version' in value
    ? { ...(value as Record<string, unknown>), version: FINGERPRINT_SCHEMA }
    : value;
  const text = canonicalJson(pinned);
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

/**
 * True when `incoming` contains none of the goals or races that `current` has. A newer version
 * of the same plan almost always keeps some; a plan that keeps none is probably a different
 * plan (for instance one uploaded afresh after the synced copy was deleted), so the device's
 * plan is backed up before such a copy replaces it.
 */
export function sharesNothing(current: AppData, incoming: AppData): boolean {
  const mine = [...current.goals.map((g) => `g:${g.id}`), ...current.races.map((r) => `r:${r.id}`)];
  if (mine.length === 0) return false;
  const theirs = new Set([...incoming.goals.map((g) => `g:${g.id}`), ...incoming.races.map((r) => `r:${r.id}`)]);
  return !mine.some((id) => theirs.has(id));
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
  /** True when something done in the app on this device changed the plan since the last sync. */
  dirty: boolean;
  /** Fingerprint of the plan as that action left it. Proves the plan on the device is the one the user made. */
  dirtyFingerprint: string | null;
  /**
   * Fingerprints of plans this device sent whose replies have not been confirmed (newest last, a few at most).
   * If the synced copy turns out to be one of them, it is this device's own upload, not someone else's change.
   */
  sentFingerprints: string[];
  /** When the plan was last changed on this device (ISO time), if it has been since sync was added. */
  localChangedAt: string | null;
  /**
   * Sync does not run until the user resumes it. 'unreadable': the stored plan could not be read at
   * start-up. 'missing': this device had synced a plan, and the stored plan was gone at start-up.
   */
  hold: 'unreadable' | 'missing' | null;
  /** Set when sync resumes after a hold: differing copies are never reconciled automatically until one sync completes. */
  ask: 'unreadable' | null;
}

export function emptyMeta(): SyncMeta {
  return { v: 1, userId: null, lastSyncedRemoteUpdatedAt: null, syncedFingerprint: null, dirty: false, dirtyFingerprint: null, sentFingerprints: [], localChangedAt: null, hold: null, ask: null };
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
    dirtyFingerprint: rec.dirty === true ? strOrNull(rec.dirtyFingerprint) : null,
    sentFingerprints: Array.isArray(rec.sentFingerprints)
      ? rec.sentFingerprints.filter((x): x is string => typeof x === 'string' && x !== '').slice(-MAX_SENT)
      : [],
    localChangedAt: strOrNull(rec.localChangedAt),
    hold: rec.hold === 'unreadable' || rec.hold === 'missing' ? rec.hold : null,
    ask: rec.ask === 'unreadable' ? 'unreadable' : null,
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

/** True when the bookkeeping on this device belongs to a different account than the one signing in. */
export function belongsToAnotherAccount(meta: SyncMeta, userId: string): boolean {
  return meta.userId !== null && meta.userId !== userId;
}

/** Bookkeeping for `userId`: kept if it already belongs to that account, otherwise reset to "never synced". */
export function metaForUser(meta: SyncMeta, userId: string): SyncMeta {
  if (meta.userId === userId) return meta;
  return { ...emptyMeta(), userId, localChangedAt: meta.localChangedAt, hold: meta.hold, ask: meta.ask };
}

/**
 * How the plan on this device relates to the last sync.
 * - 'clean': identical to what was synced.
 * - 'edited': different, and the difference is the result of something done in the app here
 *   (the user-action flag is set and describes exactly this plan).
 * - 'unexplained': different, with no record of the user making it so (a plan that failed to
 *   load and came up empty, storage cleared behind the app's back, an older build). Sync never
 *   uploads a plan in this state by itself.
 */
export type LocalState = 'clean' | 'edited' | 'unexplained';

export function localState(meta: SyncMeta, localFingerprint: string, localEmpty: boolean): LocalState {
  if (localFingerprint === meta.syncedFingerprint) return 'clean';
  if (!meta.dirty) return 'unexplained';
  if (meta.dirtyFingerprint === localFingerprint) return 'edited';
  // Bookkeeping written before fingerprints were recorded: trusted for a plan with content, never for an empty one.
  return meta.dirtyFingerprint === null && !localEmpty ? 'edited' : 'unexplained';
}

/** Bookkeeping after an action in the app changed the plan. Returns the same object when nothing needs recording. */
export function noteLocalChange(meta: SyncMeta, localFingerprint: string, nowIso: string): SyncMeta {
  // A change that lands exactly on the synced state came from sync itself (here or in another tab).
  if (localFingerprint === meta.syncedFingerprint) return meta;
  return { ...meta, dirty: true, dirtyFingerprint: localFingerprint, localChangedAt: nowIso };
}

/**
 * Bookkeeping after this device and the synced copy were made to match on the plan with `sentFingerprint`.
 * An edit made while that upload was in flight stays flagged.
 */
export function noteSynced(meta: SyncMeta, sentFingerprint: string, remoteUpdatedAt: string): SyncMeta {
  const editedSince = meta.dirty && meta.dirtyFingerprint !== null && meta.dirtyFingerprint !== sentFingerprint;
  return {
    ...meta,
    lastSyncedRemoteUpdatedAt: remoteUpdatedAt,
    syncedFingerprint: sentFingerprint,
    dirty: editedSince,
    dirtyFingerprint: editedSince ? meta.dirtyFingerprint : null,
    sentFingerprints: [],
    ask: null,
  };
}

const MAX_SENT = 5;

/** Bookkeeping just before a plan is sent: remembered until an upload is confirmed. */
export function noteSending(meta: SyncMeta, print: string): SyncMeta {
  return { ...meta, sentFingerprints: [...meta.sentFingerprints.filter((x) => x !== print), print].slice(-MAX_SENT) };
}

/** What is stored under the plan's own key right now: nothing, a readable plan, or text the app cannot read. */
export function inspectStoredPlan(
  storage: StorageLike | null,
  parseText: (text: string) => { ok: boolean },
): { state: 'missing' | 'ok' } | { state: 'unreadable'; raw: string } {
  if (!storage) return { state: 'missing' };
  let text: string | null;
  try {
    text = storage.getItem(PLAN_KEY);
  } catch {
    return { state: 'missing' };
  }
  if (text === null) return { state: 'missing' };
  return parseText(text).ok ? { state: 'ok' } : { state: 'unreadable', raw: text };
}

/**
 * Should sync be held at start-up? Yes when the stored plan cannot be read, and also when it is
 * simply gone although the bookkeeping says this device had synced a plan with content: in both
 * cases the app opens empty through no action of the user, and whatever is made next must not
 * quietly replace the synced copy.
 */
export function startupHold(storage: StorageLike | null, parseText: (text: string) => { ok: boolean }): 'unreadable' | 'missing' | null {
  const stored = inspectStoredPlan(storage, parseText);
  if (stored.state === 'unreadable') return 'unreadable';
  if (stored.state === 'ok') return null;
  const meta = readMeta(storage);
  const hadPlan = meta.lastSyncedRemoteUpdatedAt !== null && meta.syncedFingerprint !== fingerprint(emptyData());
  return hadPlan ? 'missing' : null;
}

/**
 * The kept copy of an unreadable plan may be removed once the matter is settled: no hold, no
 * pending question, and a readable plan stored again.
 */
export function unreadableCopyIsStale(storage: StorageLike | null, parseText: (text: string) => { ok: boolean }): boolean {
  const meta = readMeta(storage);
  return meta.hold === null && meta.ask === null && inspectStoredPlan(storage, parseText).state === 'ok';
}

// ---------------------------------------------------------------- backups

export type BackupSource = 'device' | 'synced';
/**
 * Why a copy was set aside. 'conflict': it lost a "which version?" choice. 'emptied': an empty
 * synced copy replaced it. 'account': it belonged to another account's sign-in on this device.
 * 'unrelated': a synced copy that shares none of its goals or races replaced it.
 */
export type BackupReason = 'conflict' | 'emptied' | 'account' | 'unrelated';

export interface SyncBackup {
  v: 1;
  id: string;
  /** When the copy was set aside (ISO time, this device's clock). */
  savedAt: string;
  /** Which copy this is: the one that was on this device, or the synced one. */
  source: BackupSource;
  reason: BackupReason;
  /** When that copy was last changed, if known. */
  changedAt: string | null;
  /** True once the user has downloaded it. Only exported backups may be dropped to make room. */
  exported: boolean;
  data: AppData;
}

type Parse = (raw: unknown) => { ok: true; data: AppData } | { ok: false; error: string };
/** What goes into a new backup; the id and the exported flag are filled in by addBackup. */
export type NewBackup = Omit<SyncBackup, 'v' | 'id' | 'exported'>;
export type BackupAdded =
  | { ok: true; id: string }
  /** 'full': MAX_BACKUPS unexported backups already. 'storage': the browser refused the write. Nothing was changed. */
  | { ok: false; reason: 'full' | 'storage' };

function parseBackup(raw: unknown, parse: Parse, id: string): SyncBackup | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (rec.v !== 1 || typeof rec.savedAt !== 'string') return null;
  const parsed = parse(rec.data);
  if (!parsed.ok) return null;
  return {
    v: 1,
    id,
    savedAt: rec.savedAt,
    source: rec.source === 'synced' ? 'synced' : 'device',
    reason: rec.reason === 'emptied' || rec.reason === 'account' || rec.reason === 'unrelated' ? rec.reason : 'conflict',
    changedAt: strOrNull(rec.changedAt),
    exported: rec.exported === true,
    data: parsed.data,
  };
}

/**
 * A stored backup this build cannot read (for instance one saved by a newer version of the app).
 * It is kept exactly as stored and can be exported raw or deleted by the user, nothing else.
 */
export interface UnreadBackup {
  id: string;
  /** When it was set aside, if that much can be read. */
  savedAt: string | null;
  /** The entry exactly as stored. */
  raw: unknown;
}

/** One stored entry: `raw` is always what is on disk; `backup` is its parsed form when this build can read it. */
interface Entry {
  id: string;
  raw: unknown;
  backup: SyncBackup | null;
}

interface Loaded {
  entries: Entry[];
  /** The old single-slot backup was read and is the first entry. */
  legacyIncluded: boolean;
  /** The list key holds text that is not a list at all. */
  corrupt: string | null;
}

function loadEntries(storage: StorageLike, parse: Parse): Loaded {
  const entries: Entry[] = [];
  let legacyIncluded = false;
  let corrupt: string | null = null;
  try {
    const legacy = storage.getItem(SYNC_BACKUP_KEY);
    if (legacy !== null) {
      const raw: unknown = JSON.parse(legacy);
      const one = parseBackup(raw, parse, 'legacy');
      // An old slot this build cannot read stays where it is, under its own key.
      if (one) {
        entries.push({ id: 'legacy', raw, backup: one });
        legacyIncluded = true;
      }
    }
  } catch {
    // An unreadable old slot is left alone.
  }
  let text: string | null = null;
  try {
    text = storage.getItem(SYNC_BACKUPS_KEY);
  } catch {
    text = null;
  }
  if (text !== null) {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      raw = undefined;
    }
    if (Array.isArray(raw)) {
      raw.forEach((item: unknown, index) => {
        const own = typeof item === 'object' && item !== null && !Array.isArray(item) ? (item as Record<string, unknown>).id : undefined;
        let id = typeof own === 'string' && own !== '' ? own.slice(0, 100) : `b${index}`;
        while (entries.some((e) => e.id === id)) id += '+';
        entries.push({ id, raw: item, backup: parseBackup(item, parse, id) });
      });
    } else {
      corrupt = text;
    }
  }
  return { entries, legacyIncluded, corrupt };
}

/**
 * Every backup this build can read, oldest first. `parse` is the app's own import validation.
 * A backup from the old single slot is included. Entries it cannot read are listed by readUnreadBackups.
 */
export function readBackups(storage: StorageLike | null, parse: Parse): SyncBackup[] {
  if (!storage) return [];
  return loadEntries(storage, parse).entries.flatMap((e) => (e.backup ? [e.backup] : []));
}

/** Stored backups this build cannot read. They are never dropped or rewritten, only carried along. */
export function readUnreadBackups(storage: StorageLike | null, parse: Parse): UnreadBackup[] {
  if (!storage) return [];
  return loadEntries(storage, parse).entries.flatMap((e) => {
    if (e.backup) return [];
    const savedAt = typeof e.raw === 'object' && e.raw !== null ? (e.raw as Record<string, unknown>).savedAt : undefined;
    return [{ id: e.id, savedAt: typeof savedAt === 'string' ? savedAt.slice(0, 100) : null, raw: e.raw }];
  });
}

/**
 * Writes the list back. Entries this build could not read go back exactly as they were. Text that
 * was not a list at all is first copied to a recovery key; if that copy cannot be made, nothing is written.
 */
function writeEntries(storage: StorageLike, loaded: Loaded, entries: Entry[]): boolean {
  if (loaded.corrupt !== null) {
    try {
      let kept: unknown = [];
      try {
        kept = JSON.parse(storage.getItem(BACKUPS_RECOVERY_KEY) ?? '[]');
      } catch {
        kept = [];
      }
      const list = Array.isArray(kept) ? kept.filter((x): x is string => typeof x === 'string') : [];
      if (!list.includes(loaded.corrupt)) list.push(loaded.corrupt);
      storage.setItem(BACKUPS_RECOVERY_KEY, JSON.stringify(list));
    } catch {
      return false;
    }
  }
  try {
    storage.setItem(SYNC_BACKUPS_KEY, JSON.stringify(entries.map((e) => (e.backup ? { ...e.backup, id: e.id } : e.raw))));
  } catch {
    return false;
  }
  if (loaded.legacyIncluded) {
    try {
      storage.removeItem(SYNC_BACKUP_KEY); // the old slot now lives in the list
    } catch {
      // Left in place; it is read again under the same id and written over itself.
    }
  }
  return true;
}

/**
 * Sets a copy aside. Room is only ever made by dropping the oldest backup the user has already
 * exported; when the list is full of anything else the answer is 'full' and the caller must stop
 * and ask. A copy identical to one already kept is not stored twice.
 */
export function addBackup(storage: StorageLike | null, parse: Parse, backup: NewBackup): BackupAdded {
  if (!storage) return { ok: false, reason: 'storage' };
  const loaded = loadEntries(storage, parse);
  let entries = loaded.entries;
  const print = fingerprint(backup.data);
  const same = entries.find((e) => e.backup && fingerprint(e.backup.data) === print);
  if (same) return { ok: true, id: same.id };
  while (entries.length >= MAX_BACKUPS) {
    const droppable = entries.find((e) => e.backup?.exported === true);
    if (!droppable) return { ok: false, reason: 'full' };
    entries = entries.filter((e) => e !== droppable);
  }
  let id = `${backup.savedAt}-${print}`;
  while (entries.some((e) => e.id === id)) id += '+';
  const added: SyncBackup = { ...backup, v: 1, id, exported: false };
  entries = [...entries, { id, raw: added, backup: added }];
  return writeEntries(storage, loaded, entries) ? { ok: true, id } : { ok: false, reason: 'storage' };
}

/** Removes one backup (readable or not). Only ever called from the user's own confirmed "Delete". */
export function deleteBackup(storage: StorageLike | null, parse: Parse, id: string): boolean {
  if (!storage) return false;
  const loaded = loadEntries(storage, parse);
  if (!loaded.entries.some((e) => e.id === id)) return false;
  return writeEntries(storage, loaded, loaded.entries.filter((e) => e.id !== id));
}

export function markBackupExported(storage: StorageLike | null, parse: Parse, id: string): boolean {
  if (!storage) return false;
  const loaded = loadEntries(storage, parse);
  if (!loaded.entries.some((e) => e.id === id && e.backup)) return false;
  const entries = loaded.entries.map((e) => (e.id === id && e.backup ? { ...e, backup: { ...e.backup, exported: true } } : e));
  return writeEntries(storage, loaded, entries);
}

// ---------------------------------------------------------------- the conflict rule

export interface LocalFacts {
  /** Nothing planned on this device. */
  empty: boolean;
  /** How the plan here relates to the last sync (see LocalState). Not used on a first sync. */
  state: LocalState;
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

export type ConflictReason =
  /** First sync on a device that already has a plan, and the account has a different one. */
  | 'first-sync'
  /** Changed here and elsewhere since the last sync. */
  | 'both-changed'
  /** The plan here differs from the synced copy, with no record of it being changed here. */
  | 'device-differs'
  /** The stored plan could not be read at start-up, and a plan has been made here since. */
  | 'local-unreadable'
  /** The plan on this device was last synced by a different account. */
  | 'other-account';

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
  | { action: 'conflict'; reason: 'first-sync' | 'both-changed' | 'device-differs' }
  /** The synced copy cannot be used; nothing is overwritten on either side. */
  | { action: 'refuse'; reason: 'schema-too-new' | 'remote-invalid' }
  /** This device synced before and the synced copy is gone: it was deleted. Sync ends here; the plan stays. */
  | { action: 'deleted' };

/**
 * The whole sync rule, as a pure function of what is known about each side.
 * `remote` is null when the account has no synced copy.
 *
 * Whether the synced copy changed is judged by `updated_at !== lastSynced`
 * (both are the server's own timestamps), never by comparing device clocks.
 *
 * Two promises hold for every input (see the tests): a plan with content is
 * only ever replaced when it is identical to what was last synced, or after
 * asking; and the synced copy is only ever written over when this device has
 * seen that exact version and the user changed the plan here, or after asking.
 */
export function decideSync(local: LocalFacts, remote: RemoteFacts | null, supportedSchema: number): Decision {
  if (remote === null) {
    // Synced before, and now there is no copy: someone deleted it. Do not put it back.
    if (local.lastSynced !== null) return { action: 'deleted' };
    return local.empty ? { action: 'none' } : { action: 'push' };
  }
  // A copy written by a newer app is never read and never overwritten.
  if (remote.schemaVersion > supportedSchema) return { action: 'refuse', reason: 'schema-too-new' };
  if (!remote.valid) return { action: 'refuse', reason: 'remote-invalid' };
  if (remote.sameAsLocal) return local.lastSynced === remote.updatedAt && local.state === 'clean' ? { action: 'none' } : { action: 'adopt' };

  if (local.lastSynced === null) {
    // First sync on this device for this account.
    if (local.empty) return { action: 'pull' };
    if (remote.empty) return { action: 'push' }; // an empty row has nothing to lose
    return { action: 'conflict', reason: 'first-sync' };
  }

  const remoteChanged = remote.updatedAt !== local.lastSynced;
  switch (local.state) {
    case 'clean':
      return remoteChanged ? { action: 'pull' } : { action: 'none' };
    case 'edited':
      return remoteChanged ? { action: 'conflict', reason: 'both-changed' } : { action: 'push' };
    case 'unexplained':
      // Nothing here to lose: take the synced copy back. An empty plan nobody made empty is never uploaded.
      if (local.empty) return { action: 'pull' };
      return { action: 'conflict', reason: remoteChanged ? 'both-changed' : 'device-differs' };
  }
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

export type SyncStatus = 'local' | 'synced' | 'syncing' | 'offline' | 'error' | 'conflict' | 'paused';

/** The words shown in the header chip. */
export const STATUS_LABEL: Record<SyncStatus, string> = {
  local: 'Local only',
  synced: 'Synced',
  syncing: 'Syncing…',
  offline: 'Offline, saved on this device',
  error: 'Sync error',
  conflict: 'Sync paused: choose a version',
  paused: 'Sync paused',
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
  if (code === 'signup_disabled' || /signups? not allowed/i.test(message)) return 'New accounts are closed for this app. Sign in with an existing account.';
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
  /** Sync is held because the stored plan could not be read. */
  held?: boolean;
}): SyncStatus {
  if (!input.configured) return 'local';
  if (input.held) return 'paused';
  if (!input.signedIn) {
    if (!input.restoring) return 'local';
    return input.loadFailed ? 'offline' : 'syncing';
  }
  const engine = input.engine;
  if (!engine) return 'syncing';
  if (engine.phase === 'conflict') return 'conflict';
  if (engine.phase === 'offline') return 'offline';
  if (engine.phase === 'error' || engine.phase === 'ended') return 'error';
  if (engine.phase === 'syncing' || engine.pending) return 'syncing';
  return 'synced';
}
