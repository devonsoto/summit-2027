import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, emptyData } from '../types';
import type { AppData } from '../types';
import { parseAppData } from './storage';
import type { StorageLike } from './storage';
import {
  STATUS_LABEL, SYNC_BACKUP_KEY, SYNC_META_KEY, authLinkError, authMessage, canonicalJson, classifyError, clearBackup, countsOf,
  decideSync, describeCounts, emptyMeta, fingerprint, isDirty, isEmptyData, metaForUser, noteLocalChange, noteSynced, parseMeta,
  readBackup, readMeta, readSyncConfig, statusOf, urlHasAuthParams, writeBackup, writeMeta,
} from './sync';
import type { Decision, LocalFacts, RemoteFacts, SyncMeta } from './sync';
import type { EngineState } from './syncEngine';
import { makeGoal, makeRace } from './testdata';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const throwingStorage: StorageLike = {
  getItem: () => { throw new Error('denied'); },
  setItem: () => { throw new Error('quota'); },
  removeItem: () => { throw new Error('denied'); },
};

const plan = (over: Partial<AppData> = {}): AppData => ({ ...emptyData(), goals: [makeGoal()], ...over });

describe('readSyncConfig', () => {
  it('is null (sync off) unless both settings are present and usable', () => {
    expect(readSyncConfig({})).toBeNull();
    expect(readSyncConfig({ VITE_SUPABASE_URL: 'https://x.supabase.co' })).toBeNull();
    expect(readSyncConfig({ VITE_SUPABASE_PUBLISHABLE_KEY: 'k' })).toBeNull();
    expect(readSyncConfig({ VITE_SUPABASE_URL: '  ', VITE_SUPABASE_PUBLISHABLE_KEY: 'k' })).toBeNull();
    expect(readSyncConfig({ VITE_SUPABASE_URL: 'not a url', VITE_SUPABASE_PUBLISHABLE_KEY: 'k' })).toBeNull();
    expect(readSyncConfig({ VITE_SUPABASE_URL: 'ftp://x.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'k' })).toBeNull();
    expect(readSyncConfig({ VITE_SUPABASE_URL: 42, VITE_SUPABASE_PUBLISHABLE_KEY: true })).toBeNull();
  });

  it('trims the values and drops a trailing slash', () => {
    expect(readSyncConfig({ VITE_SUPABASE_URL: ' https://x.supabase.co/ ', VITE_SUPABASE_PUBLISHABLE_KEY: ' key ' }))
      .toEqual({ url: 'https://x.supabase.co', key: 'key' });
  });
});

describe('emailed links', () => {
  it('notices the result of a link in the address', () => {
    expect(urlHasAuthParams('#access_token=abc&type=recovery', '')).toBe(true);
    expect(urlHasAuthParams('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid', '')).toBe(true);
    expect(urlHasAuthParams('', '?code=abc')).toBe(true);
    expect(urlHasAuthParams('#settings', '')).toBe(false);
    expect(urlHasAuthParams('', '')).toBe(false);
  });

  it('reads the message from a failed link', () => {
    expect(authLinkError('#error=access_denied&error_description=Email+link+is+invalid+or+has+expired', '')).toBe('Email link is invalid or has expired');
    expect(authLinkError('', '?error_description=Nope')).toBe('Nope');
    expect(authLinkError('#settings', '')).toBeNull();
    expect(authLinkError('#error_description=', '')).toBe('That link did not work.');
  });
});

describe('fingerprint', () => {
  it('ignores key order, so a copy that came back from the database compares equal', () => {
    const a = { version: 2, goals: [{ id: 'g', title: 't' }], settings: { birthday: null, campsSeen: 0 } };
    const b = { settings: { campsSeen: 0, birthday: null }, goals: [{ title: 't', id: 'g' }], version: 2 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(fingerprint(a)).toBe(fingerprint(b));
  });

  it('changes when any value changes, and keeps array order significant', () => {
    const base = plan();
    expect(fingerprint(plan())).toBe(fingerprint(base));
    expect(fingerprint(plan({ goals: [makeGoal({ title: 'Other' })] }))).not.toBe(fingerprint(base));
    expect(fingerprint({ a: [1, 2] })).not.toBe(fingerprint({ a: [2, 1] }));
    expect(fingerprint(emptyData())).not.toBe(fingerprint(base));
  });

  it('treats undefined like JSON does', () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalJson([undefined, 1])).toBe('[null,1]');
    expect(canonicalJson('x')).toBe('"x"');
    expect(canonicalJson(null)).toBe('null');
  });
});

describe('isEmptyData and counts', () => {
  it('is empty only with no goals, races, check-ins or birthday', () => {
    expect(isEmptyData(emptyData())).toBe(true);
    expect(isEmptyData({ ...emptyData(), settings: { birthday: null, campsSeen: 3 } })).toBe(true);
    expect(isEmptyData(plan())).toBe(false);
    expect(isEmptyData({ ...emptyData(), races: [makeRace()] })).toBe(false);
    expect(isEmptyData({ ...emptyData(), settings: { birthday: '03-14', campsSeen: 0 } })).toBe(false);
  });

  it('describes counts in words', () => {
    expect(describeCounts(countsOf(plan({ races: [makeRace(), makeRace({ id: 'r2' })] })))).toBe('1 goal, 2 races, 0 check-ins');
    expect(describeCounts({ goals: 2, races: 1, checkIns: 1 })).toBe('2 goals, 1 race, 1 check-in');
  });
});

describe('bookkeeping', () => {
  const synced: SyncMeta = { v: 1, userId: 'u1', lastSyncedRemoteUpdatedAt: 'T1', syncedFingerprint: 'F1', dirty: false, localChangedAt: 'L1' };

  it('lives under its own keys, apart from the plan', () => {
    expect(SYNC_META_KEY).not.toBe('summit-2027:data');
    expect(SYNC_BACKUP_KEY).not.toBe('summit-2027:data');
    expect(SYNC_BACKUP_KEY).not.toBe(SYNC_META_KEY);
  });

  it('round-trips through storage', () => {
    const storage = memoryStorage();
    expect(readMeta(storage)).toEqual(emptyMeta());
    expect(writeMeta(storage, synced)).toBe(true);
    expect(readMeta(storage)).toEqual(synced);
    expect([...storage.map.keys()]).toEqual([SYNC_META_KEY]);
  });

  it('treats unreadable bookkeeping as "never synced" rather than guessing', () => {
    expect(parseMeta('{broken')).toEqual(emptyMeta());
    expect(parseMeta('[]')).toEqual(emptyMeta());
    expect(parseMeta('{"v":2,"lastSyncedRemoteUpdatedAt":"T1"}')).toEqual(emptyMeta());
    // A last-synced time without the matching fingerprint is not trusted.
    expect(parseMeta('{"v":1,"userId":"u1","lastSyncedRemoteUpdatedAt":"T1","dirty":true}')).toEqual({ ...emptyMeta(), userId: 'u1', dirty: true });
  });

  it('survives storage that throws or is missing', () => {
    expect(readMeta(throwingStorage)).toEqual(emptyMeta());
    expect(readMeta(null)).toEqual(emptyMeta());
    expect(writeMeta(throwingStorage, synced)).toBe(false);
    expect(writeMeta(null, synced)).toBe(false);
  });

  it('starts again as a first sync for a different account, keeping only the local change time', () => {
    expect(metaForUser(synced, 'u1')).toBe(synced);
    expect(metaForUser(synced, 'u2')).toEqual({ ...emptyMeta(), userId: 'u2', localChangedAt: 'L1' });
    expect(metaForUser(emptyMeta(), 'u1')).toEqual({ ...emptyMeta(), userId: 'u1' });
  });

  it('marks a local change dirty, but not a change that lands on the synced state', () => {
    expect(noteLocalChange(synced, 'F2', 'L2')).toEqual({ ...synced, dirty: true, localChangedAt: 'L2' });
    expect(noteLocalChange(synced, 'F1', 'L2')).toBe(synced);
  });

  it('is dirty when flagged or when the plan no longer matches what was synced', () => {
    expect(isDirty(synced, 'F1')).toBe(false);
    expect(isDirty(synced, 'F2')).toBe(true);
    expect(isDirty({ ...synced, dirty: true }, 'F1')).toBe(true);
    expect(isDirty(emptyMeta(), 'F1')).toBe(true);
  });

  it('records a completed sync', () => {
    expect(noteSynced({ ...synced, dirty: true }, 'F9', 'T9')).toEqual({ ...synced, dirty: false, syncedFingerprint: 'F9', lastSyncedRemoteUpdatedAt: 'T9' });
  });
});

describe('backup slot', () => {
  it('round-trips, validating the copy like an import', () => {
    const storage = memoryStorage();
    expect(readBackup(storage, parseAppData)).toBeNull();
    const backup = { v: 1 as const, savedAt: '2027-01-01T10:00:00.000Z', source: 'synced' as const, reason: 'conflict' as const, changedAt: 'T1', data: plan() };
    expect(writeBackup(storage, backup)).toBe(true);
    expect(readBackup(storage, parseAppData)).toEqual(backup);
    clearBackup(storage);
    expect(readBackup(storage, parseAppData)).toBeNull();
  });

  it('reports a damaged slot as empty and never throws', () => {
    expect(readBackup(memoryStorage({ [SYNC_BACKUP_KEY]: '{broken' }), parseAppData)).toBeNull();
    expect(readBackup(memoryStorage({ [SYNC_BACKUP_KEY]: '{"v":1,"savedAt":"x","data":{"goals":"no"}}' }), parseAppData)).toBeNull();
    expect(readBackup(throwingStorage, parseAppData)).toBeNull();
    expect(readBackup(null, parseAppData)).toBeNull();
    expect(writeBackup(throwingStorage, { v: 1, savedAt: 'x', source: 'device', reason: 'conflict', changedAt: null, data: plan() })).toBe(false);
    expect(() => clearBackup(throwingStorage)).not.toThrow();
  });
});

describe('decideSync', () => {
  const V = SCHEMA_VERSION;
  const local = (over: Partial<LocalFacts> = {}): LocalFacts => ({ empty: false, dirty: false, lastSynced: 'T1', ...over });
  const remote = (over: Partial<RemoteFacts> = {}): RemoteFacts => ({ updatedAt: 'T1', schemaVersion: V, valid: true, empty: false, sameAsLocal: false, ...over });

  // Each row: what is known, and the one action the rule must choose.
  const table: [string, LocalFacts, RemoteFacts | null, Decision][] = [
    // ── No synced copy ──
    ['first sign-in, nothing anywhere', local({ empty: true, lastSynced: null }), null, { action: 'none' }],
    ['first sign-in, remote empty: upload local', local({ lastSynced: null }), null, { action: 'push' }],
    ['first sign-in, remote empty, local marked dirty: upload local', local({ lastSynced: null, dirty: true }), null, { action: 'push' }],
    ['synced before, copy deleted elsewhere: upload again', local(), null, { action: 'push' }],
    ['synced before, copy deleted elsewhere, local emptied: upload again', local({ empty: true, dirty: true }), null, { action: 'push' }],

    // ── First sync on this device, synced copy exists ──
    ['first sign-in, local empty: take remote', local({ empty: true, lastSynced: null }), remote({ updatedAt: 'T5' }), { action: 'pull' }],
    ['first sign-in, local empty but flagged dirty: still take remote', local({ empty: true, dirty: true, lastSynced: null }), remote(), { action: 'pull' }],
    ['first sign-in, remote row holds nothing: upload local', local({ lastSynced: null }), remote({ empty: true }), { action: 'push' }],
    ['first sign-in, both have data: ask', local({ lastSynced: null }), remote(), { action: 'conflict', reason: 'first-sync' }],
    ['first sign-in, both have data and local dirty: ask', local({ lastSynced: null, dirty: true }), remote(), { action: 'conflict', reason: 'first-sync' }],
    ['first sign-in, both hold the same plan: just record it', local({ lastSynced: null }), remote({ sameAsLocal: true }), { action: 'adopt' }],
    ['first sign-in, both empty: just record it', local({ empty: true, lastSynced: null }), remote({ empty: true, sameAsLocal: true }), { action: 'adopt' }],

    // ── Synced before ──
    ['nothing changed anywhere', local(), remote(), { action: 'none' }],
    ['local dirty, remote unchanged: push', local({ dirty: true }), remote(), { action: 'push' }],
    ['local emptied (reset), remote unchanged: push the reset', local({ dirty: true, empty: true }), remote(), { action: 'push' }],
    ['remote newer, local clean: take remote', local(), remote({ updatedAt: 'T2' }), { action: 'pull' }],
    ['remote newer and empty, local clean: take remote', local(), remote({ updatedAt: 'T2', empty: true }), { action: 'pull' }],
    ['remote "older" timestamp but different, local clean: still take remote', local({ lastSynced: 'T5' }), remote({ updatedAt: 'T2' }), { action: 'pull' }],
    ['both changed: ask', local({ dirty: true }), remote({ updatedAt: 'T2' }), { action: 'conflict', reason: 'both-changed' }],
    ['both changed, local emptied: ask', local({ dirty: true, empty: true }), remote({ updatedAt: 'T2' }), { action: 'conflict', reason: 'both-changed' }],
    ['both changed, remote emptied: ask', local({ dirty: true }), remote({ updatedAt: 'T2', empty: true }), { action: 'conflict', reason: 'both-changed' }],
    ['both changed to the same plan: just record it', local({ dirty: true }), remote({ updatedAt: 'T2', sameAsLocal: true }), { action: 'adopt' }],

    // ── Copies that cannot be used ──
    ['remote schema newer, local clean: refuse', local(), remote({ schemaVersion: V + 1, valid: false, updatedAt: 'T2' }), { action: 'refuse', reason: 'schema-too-new' }],
    ['remote schema newer, local dirty: refuse (never push over it)', local({ dirty: true }), remote({ schemaVersion: V + 1, valid: false }), { action: 'refuse', reason: 'schema-too-new' }],
    ['remote schema newer, first sign-in with empty device: refuse', local({ empty: true, lastSynced: null }), remote({ schemaVersion: V + 1, valid: false }), { action: 'refuse', reason: 'schema-too-new' }],
    ['remote unreadable, local clean: refuse', local(), remote({ valid: false, updatedAt: 'T2' }), { action: 'refuse', reason: 'remote-invalid' }],
    ['remote unreadable, local dirty: refuse (never push over it)', local({ dirty: true }), remote({ valid: false }), { action: 'refuse', reason: 'remote-invalid' }],
    ['remote unreadable, first sign-in: refuse', local({ lastSynced: null }), remote({ valid: false }), { action: 'refuse', reason: 'remote-invalid' }],
    ['older remote schema that still validates is used normally', local(), remote({ schemaVersion: 1, updatedAt: 'T2' }), { action: 'pull' }],
  ];

  it.each(table)('%s', (_name, l, r, expected) => {
    expect(decideSync(l, r, V)).toEqual(expected);
  });

  // Every combination of inputs, to check the promises the rule makes whatever the case.
  const everyCase: { l: LocalFacts; r: RemoteFacts | null }[] = [];
  for (const empty of [true, false]) {
    for (const dirty of [true, false]) {
      for (const lastSynced of [null, 'T1']) {
        const l = { empty, dirty, lastSynced };
        everyCase.push({ l, r: null });
        for (const updatedAt of ['T1', 'T2']) {
          for (const schemaVersion of [V - 1, V, V + 1]) {
            for (const valid of [true, false]) {
              for (const remoteEmpty of [true, false]) {
                for (const sameAsLocal of [true, false]) {
                  everyCase.push({ l, r: { updatedAt, schemaVersion, valid, empty: remoteEmpty, sameAsLocal } });
                }
              }
            }
          }
        }
      }
    }
  }
  const usable = (r: RemoteFacts) => r.schemaVersion <= V && r.valid;

  it('covers every combination with a known action', () => {
    expect(everyCase).toHaveLength(8 * (1 + 2 * 3 * 2 * 2 * 2));
    for (const { l, r } of everyCase) {
      expect(['none', 'push', 'pull', 'adopt', 'conflict', 'refuse']).toContain(decideSync(l, r, V).action);
    }
  });

  it('never replaces local changes without asking', () => {
    for (const { l, r } of everyCase) {
      if (decideSync(l, r, V).action !== 'pull') continue;
      // A pull only ever happens onto a device with nothing unsynced: clean since the last sync, or empty on a first sync.
      expect(l.lastSynced === null ? l.empty : !l.dirty, JSON.stringify({ l, r })).toBe(true);
      expect(r !== null && usable(r)).toBe(true);
    }
  });

  it('never uploads over a synced copy this device has not seen, unless that copy is empty', () => {
    for (const { l, r } of everyCase) {
      if (decideSync(l, r, V).action !== 'push' || r === null) continue;
      expect(usable(r), JSON.stringify({ l, r })).toBe(true);
      const seen = l.lastSynced !== null && r.updatedAt === l.lastSynced;
      const emptyOnFirstSync = l.lastSynced === null && r.empty;
      expect(seen || emptyOnFirstSync, JSON.stringify({ l, r })).toBe(true);
    }
  });

  it('never reads or overwrites a copy with a newer schema or one that fails validation', () => {
    for (const { l, r } of everyCase) {
      if (r === null || usable(r)) continue;
      const decision = decideSync(l, r, V);
      expect(decision).toEqual({ action: 'refuse', reason: r.schemaVersion > V ? 'schema-too-new' : 'remote-invalid' });
    }
  });

  it('asks whenever both sides differ and neither can be shown to be the older one', () => {
    for (const { l, r } of everyCase) {
      if (r === null || !usable(r) || r.sameAsLocal) continue;
      const firstSyncBothHaveData = l.lastSynced === null && !l.empty && !r.empty;
      const bothChanged = l.lastSynced !== null && l.dirty && r.updatedAt !== l.lastSynced;
      expect(decideSync(l, r, V).action === 'conflict', JSON.stringify({ l, r })).toBe(firstSyncBothHaveData || bothChanged);
    }
  });

  it('does nothing only when both sides are known to match (or there is nothing at all)', () => {
    for (const { l, r } of everyCase) {
      if (decideSync(l, r, V).action !== 'none') continue;
      if (r === null) expect(l.empty && l.lastSynced === null).toBe(true);
      else expect(!l.dirty && l.lastSynced === r.updatedAt).toBe(true);
    }
  });
});

describe('classifyError', () => {
  it('recognises a request that never arrived', () => {
    expect(classifyError({ message: 'TypeError: Failed to fetch', code: '', status: 0 }).kind).toBe('network');
    expect(classifyError({ message: 'TypeError: Load failed' }).kind).toBe('network');
    expect(classifyError({ message: 'TypeError: NetworkError when attempting to fetch resource.' }).kind).toBe('network');
    expect(classifyError(null).kind).toBe('network');
  });

  it('recognises row-level security and expired sessions', () => {
    expect(classifyError({ message: 'new row violates row-level security policy for table "planner_state"', code: '42501', status: 403 }).kind).toBe('permission');
    expect(classifyError({ message: 'JWT expired', code: 'PGRST303', status: 401 }).kind).toBe('auth');
  });

  it('passes anything else on with the service message', () => {
    const failure = classifyError({ message: 'canceling statement due to statement timeout', code: '57014', status: 500 });
    expect(failure.kind).toBe('other');
    expect(failure.message).toContain('statement timeout');
    expect(classifyError({ message: 'Payload too large', status: 413 }).message).toContain('too large');
  });
});

describe('authMessage', () => {
  it('explains the common sign-in failures', () => {
    expect(authMessage({ message: 'Invalid login credentials', status: 400 })).toMatch(/do not match/);
    expect(authMessage({ message: 'Email not confirmed', code: 'email_not_confirmed', status: 400 })).toMatch(/not been confirmed/);
    expect(authMessage({ message: 'Failed to fetch', name: 'AuthRetryableFetchError', status: 0 })).toMatch(/could not be reached/);
    expect(authMessage({ message: 'email rate limit exceeded', status: 429 })).toMatch(/Too many attempts/);
    expect(authMessage({ message: 'Password should be at least 6 characters.', code: 'weak_password' })).toBe('Password should be at least 6 characters.');
    expect(authMessage({ message: 'Something odd' })).toBe('Something odd');
    expect(authMessage(null)).toBe('Something went wrong. Try again.');
  });
});

describe('statusOf', () => {
  const engine = (over: Partial<EngineState> = {}): EngineState => ({ phase: 'idle', pending: false, message: null, problem: null, conflict: null, lastCheckedAt: null, ...over });
  const base = { configured: true, signedIn: true, restoring: false, loadFailed: false, engine: engine() };

  it('is "Local only" without the settings or without a sign-in', () => {
    expect(statusOf({ ...base, configured: false })).toBe('local');
    expect(statusOf({ ...base, signedIn: false, engine: null })).toBe('local');
    expect(STATUS_LABEL.local).toBe('Local only');
  });

  it('follows the engine once signed in', () => {
    expect(statusOf(base)).toBe('synced');
    expect(statusOf({ ...base, engine: null })).toBe('syncing');
    expect(statusOf({ ...base, engine: engine({ phase: 'syncing' }) })).toBe('syncing');
    expect(statusOf({ ...base, engine: engine({ pending: true }) })).toBe('syncing');
    expect(statusOf({ ...base, engine: engine({ phase: 'offline', pending: true }) })).toBe('offline');
    expect(statusOf({ ...base, engine: engine({ phase: 'error' }) })).toBe('error');
    expect(statusOf({ ...base, engine: engine({ phase: 'conflict' }) })).toBe('conflict');
  });

  it('shows a saved session being restored, and offline if that cannot start', () => {
    expect(statusOf({ ...base, signedIn: false, restoring: true, engine: null })).toBe('syncing');
    expect(statusOf({ ...base, signedIn: false, restoring: true, loadFailed: true, engine: null })).toBe('offline');
  });

  it('has the words the header shows', () => {
    expect(STATUS_LABEL).toMatchObject({ synced: 'Synced', syncing: 'Syncing…', offline: 'Offline, saved on this device', error: 'Sync error' });
  });
});
