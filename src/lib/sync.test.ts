import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, emptyData } from '../types';
import type { AppData } from '../types';
import { parseAppData, parseJson } from './storage';
import type { StorageLike } from './storage';
import {
  BACKUPS_RECOVERY_KEY, MAX_BACKUPS, PLAN_KEY, STATUS_LABEL, UNREADABLE_PLAN_KEY, SYNC_BACKUPS_KEY, SYNC_BACKUP_KEY, SYNC_META_KEY, addBackup, authLinkError, authMessage,
  belongsToAnotherAccount, canonicalJson, classifyError, countsOf, decideSync, deleteBackup, describeCounts, emptyMeta, fingerprint,
  inspectStoredPlan, isEmptyData, localState, markBackupExported, metaForUser, noteLocalChange, noteSynced, parseMeta, readBackups,
  readMeta, readSyncConfig, readUnreadBackups, startupHold, statusOf, unreadableCopyIsStale, urlHasAuthParams, writeMeta,
} from './sync';
import type { Decision, LocalFacts, LocalState, NewBackup, RemoteFacts, SyncMeta } from './sync';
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

  it('explains a failed link in its own words, never with text taken from the address', () => {
    expect(authLinkError('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', '')).toBe('That link has expired or has already been used.');
    expect(authLinkError('', '?error_description=Your+account+is+locked.+Call+555-0100')).toBe('That link did not work.');
    expect(authLinkError('#error_code=access_denied&error_description=anything', '')).toBe('That link was not accepted.');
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
  const synced: SyncMeta = { ...emptyMeta(), userId: 'u1', lastSyncedRemoteUpdatedAt: 'T1', syncedFingerprint: 'F1', localChangedAt: 'L1' };

  it('lives under its own keys, apart from the plan', () => {
    expect(new Set([SYNC_META_KEY, SYNC_BACKUPS_KEY, SYNC_BACKUP_KEY, PLAN_KEY]).size).toBe(4);
    expect(PLAN_KEY).toBe('summit-2027:data');
  });

  it('round-trips through storage', () => {
    const storage = memoryStorage();
    expect(readMeta(storage)).toEqual(emptyMeta());
    const full: SyncMeta = { ...synced, dirty: true, dirtyFingerprint: 'F2', sentFingerprints: ['F3'], hold: 'unreadable', ask: 'unreadable' };
    expect(writeMeta(storage, full)).toBe(true);
    expect(readMeta(storage)).toEqual(full);
    expect([...storage.map.keys()]).toEqual([SYNC_META_KEY]);
  });

  it('treats unreadable bookkeeping as "never synced" rather than guessing', () => {
    expect(parseMeta('{broken')).toEqual(emptyMeta());
    expect(parseMeta('[]')).toEqual(emptyMeta());
    expect(parseMeta('{"v":2,"lastSyncedRemoteUpdatedAt":"T1"}')).toEqual(emptyMeta());
    // A last-synced time without the matching fingerprint is not trusted.
    expect(parseMeta('{"v":1,"userId":"u1","lastSyncedRemoteUpdatedAt":"T1","dirty":true}')).toEqual({ ...emptyMeta(), userId: 'u1', dirty: true });
  });

  it('reads bookkeeping written by the first version of sync (no fingerprint for the dirty flag)', () => {
    const old = '{"v":1,"userId":"u1","lastSyncedRemoteUpdatedAt":"T1","syncedFingerprint":"F1","dirty":true,"localChangedAt":"L1"}';
    expect(parseMeta(old)).toEqual({ ...synced, dirty: true });
  });

  it('survives storage that throws or is missing', () => {
    expect(readMeta(throwingStorage)).toEqual(emptyMeta());
    expect(readMeta(null)).toEqual(emptyMeta());
    expect(writeMeta(throwingStorage, synced)).toBe(false);
    expect(writeMeta(null, synced)).toBe(false);
  });

  it('starts again as a first sync for a different account, and can tell that it is one', () => {
    expect(metaForUser(synced, 'u1')).toBe(synced);
    expect(metaForUser(synced, 'u2')).toEqual({ ...emptyMeta(), userId: 'u2', localChangedAt: 'L1' });
    expect(metaForUser(emptyMeta(), 'u1')).toEqual({ ...emptyMeta(), userId: 'u1' });
    expect(belongsToAnotherAccount(synced, 'u2')).toBe(true);
    expect(belongsToAnotherAccount(synced, 'u1')).toBe(false);
    expect(belongsToAnotherAccount(emptyMeta(), 'u1')).toBe(false);
  });

  it('flags a change made in the app, with the fingerprint of the plan it left', () => {
    expect(noteLocalChange(synced, 'F2', 'L2')).toEqual({ ...synced, dirty: true, dirtyFingerprint: 'F2', localChangedAt: 'L2' });
    // A change that lands on the synced state came from sync itself.
    expect(noteLocalChange(synced, 'F1', 'L2')).toBe(synced);
  });

  it('tells a plan the user changed from one that merely differs', () => {
    expect(localState(synced, 'F1', false)).toBe('clean');
    expect(localState({ ...synced, dirty: true, dirtyFingerprint: 'F2' }, 'F2', false)).toBe('edited');
    expect(localState({ ...synced, dirty: true, dirtyFingerprint: 'F2' }, 'F2', true)).toBe('edited'); // the user emptied it
    // Different from what was synced, and nobody did it in the app: never "edited".
    expect(localState(synced, 'F0', false)).toBe('unexplained');
    expect(localState(synced, 'F0', true)).toBe('unexplained');
    // The flag describes another plan than the one now on the device (e.g. it failed to load and came up empty).
    expect(localState({ ...synced, dirty: true, dirtyFingerprint: 'F2' }, 'F0', true)).toBe('unexplained');
    expect(localState({ ...synced, dirty: true, dirtyFingerprint: 'F2' }, 'F0', false)).toBe('unexplained');
    // Old bookkeeping without a fingerprint: trusted for a plan with content, never for an empty one.
    expect(localState({ ...synced, dirty: true }, 'F2', false)).toBe('edited');
    expect(localState({ ...synced, dirty: true }, 'F0', true)).toBe('unexplained');
    expect(localState(emptyMeta(), 'F1', false)).toBe('unexplained');
  });

  it('records a completed sync, keeping the flag for an edit made while it was in flight', () => {
    const sending = { ...synced, dirty: true, dirtyFingerprint: 'F9', sentFingerprints: ['F8', 'F9'], ask: 'unreadable' as const };
    expect(noteSynced(sending, 'F9', 'T9')).toEqual({ ...synced, syncedFingerprint: 'F9', lastSyncedRemoteUpdatedAt: 'T9' });
    const editedMeanwhile = { ...sending, dirtyFingerprint: 'F10' };
    expect(noteSynced(editedMeanwhile, 'F9', 'T9')).toEqual({ ...synced, syncedFingerprint: 'F9', lastSyncedRemoteUpdatedAt: 'T9', dirty: true, dirtyFingerprint: 'F10' });
  });
});

describe('inspectStoredPlan', () => {
  it('tells a missing plan from a readable one from an unreadable one', () => {
    expect(inspectStoredPlan(memoryStorage(), parseJson)).toEqual({ state: 'missing' });
    expect(inspectStoredPlan(memoryStorage({ [PLAN_KEY]: JSON.stringify(plan()) }), parseJson)).toEqual({ state: 'ok' });
    expect(inspectStoredPlan(memoryStorage({ [PLAN_KEY]: '{broken' }), parseJson)).toEqual({ state: 'unreadable', raw: '{broken' });
    expect(inspectStoredPlan(memoryStorage({ [PLAN_KEY]: '{"version":99,"goals":[],"races":[],"checkIns":[]}' }), parseJson).state).toBe('unreadable');
    expect(inspectStoredPlan(throwingStorage, parseJson)).toEqual({ state: 'missing' });
    expect(inspectStoredPlan(null, parseJson)).toEqual({ state: 'missing' });
  });
});

describe('start-up hold', () => {
  const synced: SyncMeta = { ...emptyMeta(), userId: 'u1', lastSyncedRemoteUpdatedAt: 'T1', syncedFingerprint: fingerprint(plan()) };
  const withMeta = (meta: SyncMeta, extra: Record<string, string> = {}) => memoryStorage({ [SYNC_META_KEY]: JSON.stringify(meta), ...extra });

  it('holds when the stored plan is unreadable', () => {
    expect(startupHold(memoryStorage({ [PLAN_KEY]: '{broken' }), parseJson)).toBe('unreadable');
    expect(startupHold(withMeta(synced, { [PLAN_KEY]: '{broken' }), parseJson)).toBe('unreadable');
  });

  it('holds when the plan is simply gone although this device had synced one with content', () => {
    expect(startupHold(withMeta(synced), parseJson)).toBe('missing');
  });

  it('does not hold for a device that never synced, synced an empty plan, or has a readable plan', () => {
    expect(startupHold(memoryStorage(), parseJson)).toBeNull();
    expect(startupHold(withMeta({ ...emptyMeta(), userId: 'u1' }), parseJson)).toBeNull();
    expect(startupHold(withMeta({ ...synced, syncedFingerprint: fingerprint(emptyData()) }), parseJson)).toBeNull();
    expect(startupHold(withMeta(synced, { [PLAN_KEY]: JSON.stringify(plan()) }), parseJson)).toBeNull();
    expect(startupHold(null, parseJson)).toBeNull();
  });

  it('the kept unreadable text is only stale once nothing is held or pending and a readable plan is stored', () => {
    const good = { [PLAN_KEY]: JSON.stringify(plan()), [UNREADABLE_PLAN_KEY]: '{broken' };
    expect(unreadableCopyIsStale(withMeta(synced, good), parseJson)).toBe(true);
    expect(unreadableCopyIsStale(withMeta({ ...synced, hold: 'unreadable' }, good), parseJson)).toBe(false);
    expect(unreadableCopyIsStale(withMeta({ ...synced, ask: 'unreadable' }, good), parseJson)).toBe(false);
    expect(unreadableCopyIsStale(withMeta(synced, { [PLAN_KEY]: '{broken' }), parseJson)).toBe(false);
    expect(unreadableCopyIsStale(withMeta(synced), parseJson)).toBe(false);
  });
});

describe('backups', () => {
  const entry = (n: number, over: Partial<NewBackup> = {}): NewBackup => ({
    savedAt: `2027-01-01T10:00:${String(n).padStart(2, '0')}.000Z`, source: 'device', reason: 'conflict', changedAt: null,
    data: plan({ goals: [makeGoal({ id: `g${n}`, title: `Goal ${n}` })] }), ...over,
  });
  const titles = (storage: StorageLike) => readBackups(storage, parseAppData).map((b) => b.data.goals[0]?.title);

  it('keeps every backup, oldest first, each with when, why, which side and what', () => {
    const storage = memoryStorage();
    expect(readBackups(storage, parseAppData)).toEqual([]);
    expect(addBackup(storage, parseAppData, entry(1)).ok).toBe(true);
    expect(addBackup(storage, parseAppData, entry(2, { source: 'synced', reason: 'emptied', changedAt: 'T1' })).ok).toBe(true);
    const list = readBackups(storage, parseAppData);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ savedAt: entry(1).savedAt, source: 'device', reason: 'conflict', exported: false, data: entry(1).data });
    expect(list[1]).toMatchObject({ source: 'synced', reason: 'emptied', changedAt: 'T1', exported: false });
    expect(new Set(list.map((b) => b.id)).size).toBe(2);
  });

  it('never drops an unexported backup to make room: a full list refuses the new one and changes nothing', () => {
    const storage = memoryStorage();
    for (let n = 1; n <= MAX_BACKUPS; n++) expect(addBackup(storage, parseAppData, entry(n)).ok).toBe(true);
    const before = storage.map.get(SYNC_BACKUPS_KEY);
    expect(addBackup(storage, parseAppData, entry(99))).toEqual({ ok: false, reason: 'full' });
    expect(storage.map.get(SYNC_BACKUPS_KEY)).toBe(before);
    expect(MAX_BACKUPS).toBeGreaterThanOrEqual(5);
  });

  it('may drop the oldest backup the user has already exported, and only that', () => {
    const storage = memoryStorage();
    for (let n = 1; n <= MAX_BACKUPS; n++) addBackup(storage, parseAppData, entry(n));
    const third = readBackups(storage, parseAppData)[2];
    expect(markBackupExported(storage, parseAppData, third?.id ?? '')).toBe(true);
    expect(addBackup(storage, parseAppData, entry(99)).ok).toBe(true);
    const after = titles(storage);
    expect(after).toHaveLength(MAX_BACKUPS);
    expect(after).not.toContain('Goal 3');
    expect(after).toContain('Goal 1');
    expect(after).toContain('Goal 99');
  });

  it('does not store the same copy twice', () => {
    const storage = memoryStorage();
    const first = addBackup(storage, parseAppData, entry(1));
    const again = addBackup(storage, parseAppData, { ...entry(1), savedAt: '2027-02-02T00:00:00.000Z' });
    expect(again).toEqual(first);
    expect(readBackups(storage, parseAppData)).toHaveLength(1);
  });

  it('deletes only the one asked for', () => {
    const storage = memoryStorage();
    addBackup(storage, parseAppData, entry(1));
    addBackup(storage, parseAppData, entry(2));
    const [one] = readBackups(storage, parseAppData);
    expect(deleteBackup(storage, parseAppData, one?.id ?? '')).toBe(true);
    expect(titles(storage)).toEqual(['Goal 2']);
    expect(deleteBackup(storage, parseAppData, 'no-such-id')).toBe(false);
  });

  it('carries a backup from the old single slot into the list instead of losing it', () => {
    const old = { v: 1, savedAt: '2026-12-18T20:49:00.000Z', source: 'synced', reason: 'conflict', changedAt: 'T1', data: plan({ goals: [makeGoal({ title: 'Old slot' })] }) };
    const storage = memoryStorage({ [SYNC_BACKUP_KEY]: JSON.stringify(old) });
    expect(titles(storage)).toEqual(['Old slot']);
    expect(addBackup(storage, parseAppData, entry(1)).ok).toBe(true);
    expect(titles(storage)).toEqual(['Old slot', 'Goal 1']);
    expect(storage.map.has(SYNC_BACKUP_KEY)).toBe(false);
  });

  it('says so, and changes nothing, when the browser refuses the write', () => {
    expect(addBackup(throwingStorage, parseAppData, entry(1))).toEqual({ ok: false, reason: 'storage' });
    expect(addBackup(null, parseAppData, entry(1))).toEqual({ ok: false, reason: 'storage' });
    expect(readBackups(throwingStorage, parseAppData)).toEqual([]);
    expect(readBackups(memoryStorage({ [SYNC_BACKUPS_KEY]: '{broken' }), parseAppData)).toEqual([]);
    expect(deleteBackup(null, parseAppData, 'x')).toBe(false);
  });

  describe('entries this build cannot read (N2)', () => {
    const newer = { v: 1, id: 'from-the-future', savedAt: '2027-03-03T03:03:03.000Z', source: 'device', reason: 'conflict', exported: false, data: { version: SCHEMA_VERSION + 1, goals: [{ id: 'x', title: 'Newer shape' }], somethingNew: true } };
    const oddShape = { v: 7, whatever: [1, 2, 3] };

    it('are listed as unreadable, not as backups, and not left out silently', () => {
      const storage = memoryStorage({ [SYNC_BACKUPS_KEY]: JSON.stringify([newer, oddShape]) });
      expect(readBackups(storage, parseAppData)).toEqual([]);
      expect(readUnreadBackups(storage, parseAppData)).toEqual([
        { id: 'from-the-future', savedAt: '2027-03-03T03:03:03.000Z', raw: newer },
        { id: 'b1', savedAt: null, raw: oddShape },
      ]);
    });

    it('survive every later write byte for byte: add, mark exported, delete another', () => {
      const storage = memoryStorage({ [SYNC_BACKUPS_KEY]: JSON.stringify([newer, oddShape]) });
      expect(addBackup(storage, parseAppData, entry(1)).ok).toBe(true);
      expect(addBackup(storage, parseAppData, entry(2)).ok).toBe(true);
      const [first, second] = readBackups(storage, parseAppData);
      expect(markBackupExported(storage, parseAppData, first?.id ?? '')).toBe(true);
      expect(deleteBackup(storage, parseAppData, second?.id ?? '')).toBe(true);
      const onDisk = JSON.parse(storage.map.get(SYNC_BACKUPS_KEY) ?? '[]') as unknown[];
      expect(onDisk.slice(0, 2)).toEqual([newer, oddShape]);
      expect(readUnreadBackups(storage, parseAppData).map((b) => b.raw)).toEqual([newer, oddShape]);
      expect(titles(storage)).toEqual(['Goal 1']);
    });

    it('are never dropped to make room, and count towards the cap', () => {
      const storage = memoryStorage({ [SYNC_BACKUPS_KEY]: JSON.stringify([newer]) });
      for (let n = 1; n < MAX_BACKUPS; n++) expect(addBackup(storage, parseAppData, entry(n)).ok).toBe(true);
      expect(addBackup(storage, parseAppData, entry(99))).toEqual({ ok: false, reason: 'full' });
      expect(readUnreadBackups(storage, parseAppData)).toHaveLength(1);
    });

    it('can be deleted by the user, and cannot be marked exported', () => {
      const storage = memoryStorage({ [SYNC_BACKUPS_KEY]: JSON.stringify([newer]) });
      expect(markBackupExported(storage, parseAppData, 'from-the-future')).toBe(false);
      expect(deleteBackup(storage, parseAppData, 'from-the-future')).toBe(true);
      expect(storage.map.get(SYNC_BACKUPS_KEY)).toBe('[]');
    });

    it('a list that is not a list at all is copied to a recovery key before it is written over', () => {
      const storage = memoryStorage({ [SYNC_BACKUPS_KEY]: '{"this was": "a list once' });
      expect(readBackups(storage, parseAppData)).toEqual([]);
      expect(storage.map.has(BACKUPS_RECOVERY_KEY)).toBe(false); // reading alone changes nothing
      expect(addBackup(storage, parseAppData, entry(1)).ok).toBe(true);
      expect(JSON.parse(storage.map.get(BACKUPS_RECOVERY_KEY) ?? 'null')).toEqual(['{"this was": "a list once']);
      expect(titles(storage)).toEqual(['Goal 1']);
    });

    it('and if that copy cannot be made, the corrupt list is left exactly as it is', () => {
      const storage = memoryStorage({ [SYNC_BACKUPS_KEY]: '{corrupt' });
      const set = storage.setItem;
      storage.setItem = (k, v) => {
        if (k === BACKUPS_RECOVERY_KEY) throw new Error('quota');
        set(k, v);
      };
      expect(addBackup(storage, parseAppData, entry(1))).toEqual({ ok: false, reason: 'storage' });
      expect(storage.map.get(SYNC_BACKUPS_KEY)).toBe('{corrupt');
    });

    it('an old single slot this build cannot read is left under its own key', () => {
      const storage = memoryStorage({ [SYNC_BACKUP_KEY]: JSON.stringify(newer) });
      expect(addBackup(storage, parseAppData, entry(1)).ok).toBe(true);
      expect(storage.map.get(SYNC_BACKUP_KEY)).toBe(JSON.stringify(newer));
    });
  });
});

describe('decideSync', () => {
  const V = SCHEMA_VERSION;
  const local = (over: Partial<LocalFacts> = {}): LocalFacts => ({ empty: false, state: 'clean', lastSynced: 'T1', ...over });
  const remote = (over: Partial<RemoteFacts> = {}): RemoteFacts => ({ updatedAt: 'T1', schemaVersion: V, valid: true, empty: false, sameAsLocal: false, ...over });
  const edited = { state: 'edited' as const };
  const unexplained = { state: 'unexplained' as const };

  // Each row: what is known, and the one action the rule must choose.
  const table: [string, LocalFacts, RemoteFacts | null, Decision][] = [
    // ── No synced copy ──
    ['first sign-in, nothing anywhere', local({ empty: true, lastSynced: null, ...unexplained }), null, { action: 'none' }],
    ['first sign-in, remote empty: upload local', local({ lastSynced: null, ...edited }), null, { action: 'push' }],
    ['first sign-in, plan from before sync existed: upload local', local({ lastSynced: null, ...unexplained }), null, { action: 'push' }],
    ['synced before, copy deleted elsewhere: stop, do not upload again', local(), null, { action: 'deleted' }],
    ['synced before, copy deleted elsewhere, local edited: still stop', local(edited), null, { action: 'deleted' }],
    ['synced before, copy deleted elsewhere, local empty: still stop', local({ empty: true, ...unexplained }), null, { action: 'deleted' }],

    // ── First sync on this device, synced copy exists ──
    ['first sign-in, local empty: take remote', local({ empty: true, lastSynced: null, ...unexplained }), remote({ updatedAt: 'T5' }), { action: 'pull' }],
    ['first sign-in, local emptied by the user: still take remote', local({ empty: true, lastSynced: null, ...edited }), remote(), { action: 'pull' }],
    ['first sign-in, remote row holds nothing: upload local', local({ lastSynced: null, ...edited }), remote({ empty: true }), { action: 'push' }],
    ['first sign-in, both have data: ask', local({ lastSynced: null, ...unexplained }), remote(), { action: 'conflict', reason: 'first-sync' }],
    ['first sign-in, both have data and local edited: ask', local({ lastSynced: null, ...edited }), remote(), { action: 'conflict', reason: 'first-sync' }],
    ['first sign-in, both hold the same plan: just record it', local({ lastSynced: null, ...unexplained }), remote({ sameAsLocal: true }), { action: 'adopt' }],
    ['first sign-in, both empty: just record it', local({ empty: true, lastSynced: null, ...unexplained }), remote({ empty: true, sameAsLocal: true }), { action: 'adopt' }],

    // ── Synced before ──
    ['nothing changed anywhere', local(), remote({ sameAsLocal: true }), { action: 'none' }],
    ['local edited, remote unchanged: push', local(edited), remote(), { action: 'push' }],
    ['local emptied by the user (reset), remote unchanged: push the reset', local({ empty: true, ...edited }), remote(), { action: 'push' }],
    ['remote newer, local clean: take remote', local(), remote({ updatedAt: 'T2' }), { action: 'pull' }],
    ['remote newer and empty, local clean: take remote', local(), remote({ updatedAt: 'T2', empty: true }), { action: 'pull' }],
    ['remote "older" timestamp but different, local clean: still take remote', local({ lastSynced: 'T5' }), remote({ updatedAt: 'T2' }), { action: 'pull' }],
    ['both changed: ask', local(edited), remote({ updatedAt: 'T2' }), { action: 'conflict', reason: 'both-changed' }],
    ['both changed, local emptied by the user: ask', local({ empty: true, ...edited }), remote({ updatedAt: 'T2' }), { action: 'conflict', reason: 'both-changed' }],
    ['both changed, remote emptied: ask', local(edited), remote({ updatedAt: 'T2', empty: true }), { action: 'conflict', reason: 'both-changed' }],
    ['both changed to the same plan: just record it', local(edited), remote({ updatedAt: 'T2', sameAsLocal: true }), { action: 'adopt' }],
    ['same plan but a newer timestamp, local clean: just record it', local(), remote({ updatedAt: 'T2', sameAsLocal: true }), { action: 'adopt' }],

    // ── A plan that differs with no record of the user changing it (B2) ──
    ['local came up EMPTY without the user emptying it, remote unchanged: take remote back, never upload', local({ empty: true, ...unexplained }), remote(), { action: 'pull' }],
    ['local came up empty without the user emptying it, remote changed: take remote', local({ empty: true, ...unexplained }), remote({ updatedAt: 'T2' }), { action: 'pull' }],
    ['local differs with content and no record why, remote unchanged: ask', local(unexplained), remote(), { action: 'conflict', reason: 'device-differs' }],
    ['local differs with content and no record why, remote changed: ask', local(unexplained), remote({ updatedAt: 'T2' }), { action: 'conflict', reason: 'both-changed' }],

    // ── Copies that cannot be used ──
    ['remote schema newer, local clean: refuse', local(), remote({ schemaVersion: V + 1, valid: false, updatedAt: 'T2' }), { action: 'refuse', reason: 'schema-too-new' }],
    ['remote schema newer, local edited: refuse (never push over it)', local(edited), remote({ schemaVersion: V + 1, valid: false }), { action: 'refuse', reason: 'schema-too-new' }],
    ['remote schema newer, first sign-in with empty device: refuse', local({ empty: true, lastSynced: null }), remote({ schemaVersion: V + 1, valid: false }), { action: 'refuse', reason: 'schema-too-new' }],
    ['remote unreadable, local clean: refuse', local(), remote({ valid: false, updatedAt: 'T2' }), { action: 'refuse', reason: 'remote-invalid' }],
    ['remote unreadable, local edited: refuse (never push over it)', local(edited), remote({ valid: false }), { action: 'refuse', reason: 'remote-invalid' }],
    ['remote unreadable, first sign-in: refuse', local({ lastSynced: null }), remote({ valid: false }), { action: 'refuse', reason: 'remote-invalid' }],
    ['older remote schema that still validates is used normally', local(), remote({ schemaVersion: 1, updatedAt: 'T2' }), { action: 'pull' }],
  ];

  it.each(table)('%s', (_name, l, r, expected) => {
    expect(decideSync(l, r, V)).toEqual(expected);
  });

  // Every combination of inputs, to check the promises the rule makes whatever the case.
  const everyCase: { l: LocalFacts; r: RemoteFacts | null }[] = [];
  for (const empty of [true, false]) {
    for (const state of ['clean', 'edited', 'unexplained'] as LocalState[]) {
      for (const lastSynced of [null, 'T1']) {
        const l = { empty, state, lastSynced };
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
  const show = (c: unknown) => JSON.stringify(c);

  it('covers every combination with a known action', () => {
    expect(everyCase).toHaveLength(12 * (1 + 2 * 3 * 2 * 2 * 2));
    for (const { l, r } of everyCase) {
      expect(['none', 'push', 'pull', 'adopt', 'conflict', 'refuse', 'deleted']).toContain(decideSync(l, r, V).action);
    }
  });

  it('only ever replaces a plan on the device that is empty or identical to what was last synced', () => {
    for (const { l, r } of everyCase) {
      if (decideSync(l, r, V).action !== 'pull') continue;
      expect(l.empty || (l.lastSynced !== null && l.state === 'clean'), show({ l, r })).toBe(true);
      // A plan the user emptied on purpose is not quietly refilled once the device has synced.
      if (l.lastSynced !== null && l.empty) expect(l.state, show({ l, r })).not.toBe('edited');
      expect(r !== null && usable(r)).toBe(true);
    }
  });

  it('only ever uploads over a synced copy with content when the user changed the plan here and that exact copy has been seen', () => {
    for (const { l, r } of everyCase) {
      if (decideSync(l, r, V).action !== 'push' || r === null) continue;
      expect(usable(r), show({ l, r })).toBe(true);
      if (r.empty) continue; // an empty row has nothing to lose
      expect(l.state === 'edited' && l.lastSynced !== null && r.updatedAt === l.lastSynced, show({ l, r })).toBe(true);
    }
  });

  it('never uploads an empty plan over a synced copy with content unless the user emptied it here (B2)', () => {
    for (const { l, r } of everyCase) {
      if (!l.empty || r === null || !usable(r) || r.empty) continue;
      if (decideSync(l, r, V).action === 'push') expect(l.state, show({ l, r })).toBe('edited');
    }
  });

  it('never puts back a synced copy that was deleted after this device synced', () => {
    for (const { l, r } of everyCase) {
      if (r !== null) continue;
      expect(decideSync(l, r, V)).toEqual(l.lastSynced !== null ? { action: 'deleted' } : l.empty ? { action: 'none' } : { action: 'push' });
    }
  });

  it('never reads or overwrites a copy with a newer schema or one that fails validation', () => {
    for (const { l, r } of everyCase) {
      if (r === null || usable(r)) continue;
      const decision = decideSync(l, r, V);
      expect(decision).toEqual({ action: 'refuse', reason: r.schemaVersion > V ? 'schema-too-new' : 'remote-invalid' });
    }
  });

  it('asks whenever two plans with content differ and neither is known to be an older version of the other', () => {
    for (const { l, r } of everyCase) {
      if (r === null || !usable(r) || r.sameAsLocal) continue;
      const firstSyncBothHaveData = l.lastSynced === null && !l.empty && !r.empty;
      const bothChanged = l.lastSynced !== null && l.state === 'edited' && r.updatedAt !== l.lastSynced;
      const unexplainedContent = l.lastSynced !== null && l.state === 'unexplained' && !l.empty;
      expect(decideSync(l, r, V).action === 'conflict', show({ l, r })).toBe(firstSyncBothHaveData || bothChanged || unexplainedContent);
    }
  });

  it('does nothing only when both sides are known to match (or there is nothing at all)', () => {
    for (const { l, r } of everyCase) {
      if (decideSync(l, r, V).action !== 'none') continue;
      if (r === null) expect(l.empty && l.lastSynced === null).toBe(true);
      else expect(l.state === 'clean' && l.lastSynced === r.updatedAt, show({ l, r })).toBe(true);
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
  it('explains closed sign-ups in plain words', () => {
    expect(authMessage({ message: 'Signups not allowed for this instance', status: 422, code: 'signup_disabled' })).toBe('New accounts are closed for this app. Sign in with an existing account.');
    expect(authMessage({ message: 'Signups not allowed for this instance', status: 422 })).toMatch(/New accounts are closed/);
  });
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
    // Sync that has ended (synced copy deleted) is never shown as "Synced".
    expect(statusOf({ ...base, engine: engine({ phase: 'ended' }) })).toBe('error');
  });

  it('is paused, whatever else is true, while the stored plan is unreadable', () => {
    expect(statusOf({ ...base, held: true })).toBe('paused');
    expect(statusOf({ ...base, signedIn: false, engine: null, held: true })).toBe('paused');
    expect(statusOf({ ...base, configured: false, held: true })).toBe('local');
    expect(STATUS_LABEL.paused).toBe('Sync paused');
  });

  it('shows a saved session being restored, and offline if that cannot start', () => {
    expect(statusOf({ ...base, signedIn: false, restoring: true, engine: null })).toBe('syncing');
    expect(statusOf({ ...base, signedIn: false, restoring: true, loadFailed: true, engine: null })).toBe('offline');
  });

  it('has the words the header shows', () => {
    expect(STATUS_LABEL).toMatchObject({ synced: 'Synced', syncing: 'Syncing…', offline: 'Offline, saved on this device', error: 'Sync error' });
  });
});

describe('emailed links: reading the tokens and cleaning the address', () => {
  // Imported here so the rest of this file is unchanged.
  const load = () => import('./sync');

  it('reads the tokens and whether it is a reset link', async () => {
    const { readAuthLink } = await load();
    expect(readAuthLink('#access_token=AT&refresh_token=RT&expires_in=3600&token_type=bearer&type=recovery')).toEqual({
      tokens: { access_token: 'AT', refresh_token: 'RT' }, recovery: true,
    });
    expect(readAuthLink('#access_token=AT&refresh_token=RT&type=signup')).toEqual({
      tokens: { access_token: 'AT', refresh_token: 'RT' }, recovery: false,
    });
  });

  it('returns null without both tokens', async () => {
    const { readAuthLink } = await load();
    for (const hash of ['', '#', '#settings', '#access_token=AT', '#refresh_token=RT', '#error=access_denied&error_code=otp_expired']) {
      expect(readAuthLink(hash)).toBeNull();
    }
  });

  it('removes every token and error parameter from the address, keeping the rest', async () => {
    const { addressWithoutAuthParams } = await load();
    expect(addressWithoutAuthParams('/', '', '#access_token=AT&refresh_token=RT&type=recovery')).toBe('/');
    expect(addressWithoutAuthParams('/app/', '?keep=1', '#access_token=AT&refresh_token=RT')).toBe('/app/?keep=1');
    expect(addressWithoutAuthParams('/', '?error=access_denied&error_code=otp_expired&error_description=x&keep=1', '')).toBe('/?keep=1');
    expect(addressWithoutAuthParams('/', '', '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid')).toBe('/');
    expect(addressWithoutAuthParams('/', '', '#settings')).toBe('/#settings');
    const cleaned = addressWithoutAuthParams('/', '?code=abc', '#access_token=SECRET&refresh_token=SECRET2');
    expect(cleaned).not.toMatch(/SECRET|code=/);
  });
});
