import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SCHEMA_VERSION, emptyData } from '../types';
import type { AppData } from '../types';
import { STORAGE_KEY, parseAppData } from './storage';
import type { StorageLike } from './storage';
import { PUSH_DEBOUNCE_MS, RETRY_MS, SYNC_BACKUP_KEY, SYNC_META_KEY, readBackup, readMeta } from './sync';
import { SyncEngine } from './syncEngine';
import type { EngineState } from './syncEngine';
import { supabaseRemote } from './syncRemote';
import { makeGoal, makeRace } from './testdata';

/**
 * The engine is exercised through the real table adapter (syncRemote.ts) and a
 * stand-in for the Supabase client that behaves like PostgREST over the
 * `planner_state` table: one row per user, `updated_at` set by the "trigger" on
 * every write, row-level security, jsonb key reordering, and network failures.
 */

interface Row {
  user_id: string;
  data: unknown;
  schema_version: number;
  updated_at: string;
}

/** jsonb does not keep key order (it sorts by length, then alphabetically); neither does this. */
function likeJsonb(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(likeJsonb);
  if (typeof value !== 'object' || value === null) return value;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  return Object.fromEntries(keys.map((k) => [k, likeJsonb(rec[k])]));
}

class FakeServer {
  rows = new Map<string, Row>();
  /** Every request that reached the server, e.g. "select", "insert", "update", "delete". */
  log: string[] = [];
  offline = false;
  /** 'error': writes are rejected with 42501. 'silent': updates match no row, as RLS really does for UPDATE. */
  rls: 'off' | 'error' | 'silent' = 'off';
  /** Run once, just before the next write is applied: lets a test slip another device's write in first. */
  beforeNextWrite: (() => void) | null = null;
  private tick = 0;

  stamp(): string {
    this.tick += 1;
    return `2027-01-01T00:00:00.${String(this.tick).padStart(6, '0')}+00:00`;
  }

  /** What another device (or the dashboard) would do: write straight to the table. */
  put(userId: string, data: unknown, schemaVersion = SCHEMA_VERSION): string {
    const updated_at = this.stamp();
    this.rows.set(userId, { user_id: userId, data: likeJsonb(JSON.parse(JSON.stringify(data))), schema_version: schemaVersion, updated_at });
    return updated_at;
  }

  client(authUid: string): SupabaseClient {
    const server = this;
    const from = (table: string) => {
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
      let payload: Record<string, unknown> = {};
      let single = false;
      const filters: [string, unknown][] = [];

      const run = async () => {
        await Promise.resolve();
        if (server.offline) {
          return { data: null, error: { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' }, status: 0, statusText: '' };
        }
        server.log.push(op);
        if (table !== 'planner_state') {
          return { data: null, error: { message: `relation "public.${table}" does not exist`, code: '42P01' }, status: 404, statusText: '' };
        }
        // Row-level security: only the caller's own row is ever visible.
        const visible = [...server.rows.values()].filter((r) => r.user_id === authUid);
        const matches = (r: Row) => filters.every(([col, value]) => (r as unknown as Record<string, unknown>)[col] === value);
        const denied = { data: null, error: { message: 'new row violates row-level security policy for table "planner_state"', code: '42501' }, status: 403, statusText: '' };

        if (op !== 'select') {
          server.beforeNextWrite?.();
          server.beforeNextWrite = null;
        }
        if (op === 'select') {
          const found = visible.filter(matches).map((r) => JSON.parse(JSON.stringify(r)) as Row);
          return { data: single ? found[0] ?? null : found, error: null, status: 200, statusText: 'OK' };
        }
        if (op === 'insert') {
          const userId = (payload.user_id as string | undefined) ?? authUid;
          if (server.rls !== 'off' || userId !== authUid) return denied;
          if (server.rows.has(userId)) {
            return { data: null, error: { message: 'duplicate key value violates unique constraint "planner_state_pkey"', code: '23505' }, status: 409, statusText: '' };
          }
          const row: Row = { user_id: userId, data: likeJsonb(JSON.parse(JSON.stringify(payload.data))), schema_version: (payload.schema_version as number | undefined) ?? 2, updated_at: server.stamp() };
          server.rows.set(userId, row);
          return { data: [{ updated_at: row.updated_at }], error: null, status: 201, statusText: '' };
        }
        if (op === 'update') {
          if (server.rls === 'error') return denied;
          const targets = server.rls === 'silent' ? [] : [...server.rows.values()].filter((r) => r.user_id === authUid).filter(matches);
          for (const row of targets) {
            if ('data' in payload) row.data = likeJsonb(JSON.parse(JSON.stringify(payload.data)));
            if ('schema_version' in payload) row.schema_version = payload.schema_version as number;
            row.updated_at = server.stamp();
          }
          return { data: targets.map((r) => ({ updated_at: r.updated_at })), error: null, status: 200, statusText: 'OK' };
        }
        if (server.rls === 'error') return denied;
        for (const row of visible.filter(matches)) server.rows.delete(row.user_id);
        return { data: null, error: null, status: 204, statusText: '' };
      };

      const builder = {
        select: () => builder,
        insert: (values: Record<string, unknown>) => { op = 'insert'; payload = values; return builder; },
        update: (values: Record<string, unknown>) => { op = 'update'; payload = values; return builder; },
        delete: () => { op = 'delete'; return builder; },
        eq: (column: string, value: unknown) => { filters.push([column, value]); return builder; },
        maybeSingle: () => { single = true; return builder; },
        then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => run().then(resolve, reject),
      };
      return builder;
    };
    return { from } as unknown as SupabaseClient;
  }
}

function memoryStorage(): StorageLike & { map: Map<string, string>; failWrites: boolean } {
  const map = new Map<string, string>();
  const storage = {
    map,
    failWrites: false,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (storage.failWrites) throw new Error('quota');
      map.set(k, v);
    },
    removeItem: (k: string) => void map.delete(k),
  };
  return storage;
}

const USER = 'user-1';
let clock = 0;

/** One device: its own storage and plan, signed in to the shared fake server. */
function device(server: FakeServer, initial: AppData = emptyData(), userId = USER) {
  const storage = memoryStorage();
  const dev = {
    storage,
    data: initial,
    online: true,
    states: [] as EngineState[],
    engine: null as unknown as SyncEngine,
    /** An edit made in the app: the plan changes, the provider notes it, the engine is told. */
    edit(next: AppData) {
      dev.data = next;
      const meta = readMeta(storage);
      storage.setItem(SYNC_META_KEY, JSON.stringify({ ...meta, dirty: true, localChangedAt: `local-${++clock}` }));
      dev.engine.notifyLocalChange();
    },
    get state() {
      return dev.engine.getState();
    },
    get meta() {
      return readMeta(storage);
    },
    get backup() {
      return readBackup(storage, parseAppData);
    },
    restart() {
      dev.engine.stop();
      dev.engine = make();
      return dev.engine.start();
    },
  };
  const make = () =>
    new SyncEngine({
      remote: supabaseRemote(server.client(userId), userId),
      userId,
      storage,
      getData: () => dev.data,
      applyRemote: (next) => {
        dev.data = next;
      },
      parse: parseAppData,
      schemaVersion: SCHEMA_VERSION,
      isOnline: () => dev.online,
      now: () => `now-${++clock}`,
      onState: (state) => dev.states.push(state),
    });
  dev.engine = make();
  return dev;
}

const planA = (): AppData => ({ ...emptyData(), goals: [makeGoal({ id: 'a', title: 'From device A' })] });
const planB = (): AppData => ({ ...emptyData(), goals: [makeGoal({ id: 'b', title: 'From device B' })], races: [makeRace()] });
const withGoal = (data: AppData, id: string): AppData => ({ ...data, goals: [...data.goals, makeGoal({ id, title: `Goal ${id}` })] });

/** Lets the debounce fire and every promise it started settle. */
async function afterDebounce() {
  await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('first sign-in', () => {
  it('uploads the local plan when the account has no synced copy', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    expect(server.log).toEqual(['select', 'insert']);
    expect(server.rows.get(USER)?.schema_version).toBe(SCHEMA_VERSION);
    expect(parseAppData(server.rows.get(USER)?.data)).toEqual({ ok: true, data: planA() });
    expect(a.state).toMatchObject({ phase: 'idle', pending: false, message: null });
    expect(a.meta).toMatchObject({ userId: USER, dirty: false, lastSyncedRemoteUpdatedAt: server.rows.get(USER)?.updated_at });
  });

  it('takes the synced copy when this device is empty', async () => {
    const server = new FakeServer();
    const stamp = server.put(USER, planB());
    const a = device(server);
    await a.engine.start();
    expect(a.data).toEqual(planB());
    expect(server.log).toEqual(['select']);
    expect(a.meta.lastSyncedRemoteUpdatedAt).toBe(stamp);
    expect(a.state.phase).toBe('idle');
    expect(a.backup).toBeNull();
  });

  it('does nothing when there is nothing on either side, then uploads the first thing planned', async () => {
    const server = new FakeServer();
    const a = device(server);
    await a.engine.start();
    expect(server.log).toEqual(['select']);
    expect(server.rows.size).toBe(0);
    a.edit(planA());
    expect(a.state.pending).toBe(true);
    await afterDebounce();
    expect(server.log).toEqual(['select', 'select', 'insert']);
    expect(a.state).toMatchObject({ phase: 'idle', pending: false });
  });

  it('asks, and changes nothing, when both sides already have different plans', async () => {
    const server = new FakeServer();
    const stamp = server.put(USER, planB());
    const a = device(server, planA());
    await a.engine.start();
    expect(a.state.phase).toBe('conflict');
    expect(a.state.conflict).toEqual({
      reason: 'first-sync',
      device: { changedAt: null, counts: { goals: 1, races: 0, checkIns: 0 } },
      synced: { changedAt: stamp, counts: { goals: 1, races: 1, checkIns: 0 } },
    });
    expect(a.data).toEqual(planA());
    expect(server.rows.get(USER)?.updated_at).toBe(stamp);
    expect(server.log).toEqual(['select']);
    // Further edits and wake-ups do not sneak a write through while the question is open.
    a.edit(withGoal(planA(), 'x'));
    await afterDebounce();
    await a.engine.sync();
    expect(server.log).toEqual(['select']);
  });

  it('just records the match when both sides hold the same plan (key order aside)', async () => {
    const server = new FakeServer();
    const stamp = server.put(USER, planA());
    const a = device(server, planA());
    await a.engine.start();
    expect(a.state.phase).toBe('idle');
    expect(server.log).toEqual(['select']);
    expect(a.meta).toMatchObject({ lastSyncedRemoteUpdatedAt: stamp, dirty: false });
  });

  it('treats a different account as a first sync, even after syncing with another', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.put('user-2', planB());
    // Same browser storage and plan, signed in as someone else.
    const other = new SyncEngine({
      remote: supabaseRemote(server.client('user-2'), 'user-2'), userId: 'user-2', storage: a.storage,
      getData: () => a.data, applyRemote: (next) => { a.data = next; }, parse: parseAppData, schemaVersion: SCHEMA_VERSION,
      isOnline: () => true, now: () => 'now', onState: () => undefined,
    });
    a.engine.stop();
    await other.start();
    expect(other.getState().phase).toBe('conflict');
    expect(other.getState().conflict?.reason).toBe('first-sync');
    expect(a.data).toEqual(planA());
    expect(parseAppData(server.rows.get('user-2')?.data)).toEqual({ ok: true, data: planB() });
  });
});

describe('push', () => {
  it('uploads once after a burst of edits, about 1.5 seconds after the last one', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.log = [];

    a.edit(withGoal(a.data, 'g2'));
    await vi.advanceTimersByTimeAsync(1000);
    a.edit(withGoal(a.data, 'g3'));
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS - 1);
    expect(server.log).toEqual([]);
    expect(a.state.pending).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.log).toEqual(['update']);
    const stored = parseAppData(server.rows.get(USER)?.data);
    expect(stored.ok && stored.data.goals.map((g) => g.id)).toEqual(['a', 'g2', 'g3']);
    expect(a.state).toMatchObject({ phase: 'idle', pending: false });
    expect(a.meta).toMatchObject({ dirty: false, lastSyncedRemoteUpdatedAt: server.rows.get(USER)?.updated_at });
  });

  it('sends a reset to the synced copy like any other change', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.edit(emptyData());
    await afterDebounce();
    expect(parseAppData(server.rows.get(USER)?.data)).toEqual({ ok: true, data: emptyData() });
  });

  it('goes round again when the plan is edited while an upload is in flight', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.log = [];
    a.edit(withGoal(a.data, 'g2'));
    server.beforeNextWrite = () => {
      // The user keeps typing while the request is on its way.
      a.data = withGoal(a.data, 'g3');
    };
    await afterDebounce();
    const stored = parseAppData(server.rows.get(USER)?.data);
    expect(stored.ok && stored.data.goals.map((g) => g.id)).toEqual(['a', 'g2', 'g3']);
    expect(server.log).toEqual(['update', 'select', 'update']);
    expect(a.state).toMatchObject({ phase: 'idle', pending: false });
  });
});

describe('pull', () => {
  it('takes a newer synced copy when this device has no changes of its own', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    expect(b.data).toEqual(planA());

    b.edit(withGoal(b.data, 'from-b'));
    await afterDebounce();
    // Device A comes back into view.
    await a.engine.sync();
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'from-b']);
    expect(a.meta).toMatchObject({ dirty: false, lastSyncedRemoteUpdatedAt: server.rows.get(USER)?.updated_at });
    expect(a.state.phase).toBe('idle');
    expect(a.backup).toBeNull();
    // And it does not bounce the same plan straight back.
    server.log = [];
    await a.engine.sync();
    expect(server.log).toEqual(['select']);
  });

  it('keeps a backup when an emptied synced copy clears a device that had a plan', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    b.edit(emptyData()); // "Reset everything" on device B
    await afterDebounce();
    await a.engine.sync();
    expect(a.data).toEqual(emptyData());
    expect(a.backup).toMatchObject({ source: 'device', reason: 'emptied', data: planA() });
  });

  it('refuses to clear the device if that backup cannot be saved', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.put(USER, emptyData());
    a.storage.failWrites = true;
    await a.engine.sync();
    expect(a.data).toEqual(planA());
    expect(a.state.phase).toBe('error');
    expect(a.state.message).toMatch(/nothing was changed/);
  });

  it('refuses a synced copy that fails import validation, and leaves both sides alone', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    const bad = { version: 2, goals: [{ id: 'g', title: 'No deadline' }], races: [], checkIns: [], settings: {} };
    const stamp = server.put(USER, bad);
    server.log = [];
    await a.engine.sync();
    expect(a.data).toEqual(planA());
    expect(a.state).toMatchObject({ phase: 'error', problem: 'refused' });
    expect(a.state.message).toMatch(/could not be read/);
    expect(a.state.message).toMatch(/no valid deadline/);
    // Even with local edits, the unreadable copy is not overwritten.
    a.edit(withGoal(a.data, 'g2'));
    await afterDebounce();
    expect(server.rows.get(USER)).toMatchObject({ updated_at: stamp, data: bad });
    expect(server.log.filter((op) => op !== 'select')).toEqual(['update']); // the one conditional write, which matched nothing
  });

  it('migrates an older synced schema through the same path as an import', async () => {
    const server = new FakeServer();
    const v1 = { version: 1, goals: [], races: [{ id: 'r', name: 'Old race', date: '2027-04-04', status: 'finished' }], checkIns: [], settings: {} };
    server.put(USER, v1, 1);
    const a = device(server);
    await a.engine.start();
    expect(a.data.races[0]).toMatchObject({ name: 'Old race', finishedAt: '2027-04-04' });
    expect(a.data.version).toBe(SCHEMA_VERSION);
  });
});

describe('schema too new', () => {
  it('refuses with a clear message and overwrites nothing, on a clean device', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    const future = { version: SCHEMA_VERSION + 1, goals: [], races: [], checkIns: [], settings: {}, somethingNew: true };
    const stamp = server.put(USER, future, SCHEMA_VERSION + 1);
    await a.engine.sync();
    expect(a.data).toEqual(planA());
    expect(a.state).toMatchObject({ phase: 'error', problem: 'refused' });
    expect(a.state.message).toContain('newer version of this app');
    expect(a.state.message).toContain(`schema ${SCHEMA_VERSION + 1}`);
    expect(server.rows.get(USER)).toMatchObject({ updated_at: stamp, schema_version: SCHEMA_VERSION + 1, data: future });
  });

  it('does not push local changes over it either, and offers no conflict choice that could', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    const stamp = server.put(USER, { version: SCHEMA_VERSION + 1 }, SCHEMA_VERSION + 1);
    a.edit(withGoal(a.data, 'g2'));
    await afterDebounce();
    expect(a.state).toMatchObject({ phase: 'error', problem: 'refused', conflict: null });
    expect(server.rows.get(USER)?.updated_at).toBe(stamp);
    expect(await a.engine.resolveConflict('device')).toBe(false);
    expect(server.rows.get(USER)?.updated_at).toBe(stamp);
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'g2']);
  });

  it('refuses on a first sign-in too, even when this device is empty', async () => {
    const server = new FakeServer();
    server.put(USER, { version: 99 }, 99);
    const a = device(server);
    await a.engine.start();
    expect(a.data).toEqual(emptyData());
    expect(a.state.problem).toBe('refused');
    expect(a.meta.lastSyncedRemoteUpdatedAt).toBeNull();
  });
});

describe('conflict: both sides changed', () => {
  async function diverged() {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    // A goes offline and edits; B edits and uploads.
    a.online = false;
    a.edit(withGoal(a.data, 'offline-a'));
    await afterDebounce();
    expect(a.state.phase).toBe('offline');
    b.edit(withGoal(b.data, 'online-b'));
    await afterDebounce();
    const stampB = server.rows.get(USER)?.updated_at as string;
    // A reconnects.
    a.online = true;
    server.log = [];
    await a.engine.sync();
    return { server, a, b, stampB };
  }

  it('stops and asks; nothing is overwritten on either side', async () => {
    const { server, a, stampB } = await diverged();
    expect(a.state.phase).toBe('conflict');
    expect(a.state.conflict).toMatchObject({
      reason: 'both-changed',
      device: { counts: { goals: 2, races: 0, checkIns: 0 } },
      synced: { changedAt: stampB, counts: { goals: 2, races: 0, checkIns: 0 } },
    });
    expect(a.state.conflict?.device.changedAt).toMatch(/^local-/);
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'offline-a']);
    expect(server.rows.get(USER)?.updated_at).toBe(stampB);
    // The conditional write was attempted and matched nothing; then the copy was read.
    expect(server.log).toEqual(['update', 'select']);
    expect(a.backup).toBeNull();
  });

  it('"Keep this device\'s version" uploads it and keeps the synced copy as a backup', async () => {
    const { server, a, b, stampB } = await diverged();
    expect(await a.engine.resolveConflict('device')).toBe(true);
    const stored = parseAppData(server.rows.get(USER)?.data);
    expect(stored.ok && stored.data.goals.map((g) => g.id)).toEqual(['a', 'offline-a']);
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'offline-a']);
    expect(a.state).toMatchObject({ phase: 'idle', conflict: null, pending: false });
    expect(a.backup).toMatchObject({ source: 'synced', reason: 'conflict', changedAt: stampB });
    expect(a.backup?.data.goals.map((g) => g.id)).toEqual(['a', 'online-b']);
    expect(a.meta).toMatchObject({ dirty: false, lastSyncedRemoteUpdatedAt: server.rows.get(USER)?.updated_at });
    // The other device, which has no changes of its own now, simply follows.
    await b.engine.sync();
    expect(b.data.goals.map((g) => g.id)).toEqual(['a', 'offline-a']);
    expect(b.state.phase).toBe('idle');
  });

  it('"Use the synced version" replaces this device and keeps its copy as a backup', async () => {
    const { server, a, stampB } = await diverged();
    expect(await a.engine.resolveConflict('synced')).toBe(true);
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'online-b']);
    expect(server.rows.get(USER)?.updated_at).toBe(stampB); // the synced copy was not written
    expect(a.state).toMatchObject({ phase: 'idle', conflict: null });
    expect(a.backup).toMatchObject({ source: 'device', reason: 'conflict' });
    expect(a.backup?.changedAt).toMatch(/^local-/);
    expect(a.backup?.data.goals.map((g) => g.id)).toEqual(['a', 'offline-a']);
    expect(a.meta).toMatchObject({ dirty: false, lastSyncedRemoteUpdatedAt: stampB });
    expect(server.log.filter((op) => op !== 'select')).toEqual(['update']); // only the first, unmatched, attempt
  });

  it('changes nothing if the losing copy cannot be backed up', async () => {
    const { server, a, stampB } = await diverged();
    a.storage.failWrites = true;
    expect(await a.engine.resolveConflict('synced')).toBe(false);
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'offline-a']);
    expect(await a.engine.resolveConflict('device')).toBe(false);
    expect(server.rows.get(USER)?.updated_at).toBe(stampB);
    expect(a.state.phase).toBe('conflict');
    expect(a.state.message).toMatch(/backup .* could not be saved/);
    // Once storage works again the choice goes through.
    a.storage.failWrites = false;
    expect(await a.engine.resolveConflict('device')).toBe(true);
    expect(a.state.phase).toBe('idle');
  });

  it('asks again if the synced copy changed once more while the question was open', async () => {
    const { server, a, b } = await diverged();
    b.edit(withGoal(b.data, 'b-again'));
    await afterDebounce();
    const stampB2 = server.rows.get(USER)?.updated_at as string;
    expect(await a.engine.resolveConflict('device')).toBe(true);
    // The upload only replaces the version that was shown, so the newer one is still there.
    expect(server.rows.get(USER)?.updated_at).toBe(stampB2);
    expect(a.state.phase).toBe('conflict');
    expect(a.state.conflict?.synced).toEqual({ changedAt: stampB2, counts: { goals: 3, races: 0, checkIns: 0 } });
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'offline-a']);
  });

  it('holds the question across a restart (it is derived again from the bookkeeping)', async () => {
    const { a, stampB } = await diverged();
    await a.restart();
    expect(a.state.phase).toBe('conflict');
    expect(a.state.conflict?.synced.changedAt).toBe(stampB);
  });

  it('is not a conflict when both sides were changed to the same plan', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    const same = withGoal(planA(), 'same');
    a.online = false;
    a.edit(same);
    await afterDebounce();
    const stamp = server.put(USER, same);
    a.online = true;
    await a.engine.sync();
    expect(a.state).toMatchObject({ phase: 'idle', conflict: null });
    expect(a.meta).toMatchObject({ dirty: false, lastSyncedRemoteUpdatedAt: stamp });
  });
});

describe('offline, then online', () => {
  it('keeps the change on the device, says so, and uploads when the connection returns', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.log = [];

    a.online = false;
    a.edit(withGoal(a.data, 'g2'));
    await afterDebounce();
    expect(a.state).toMatchObject({ phase: 'offline', pending: true, problem: 'network' });
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'g2']);
    expect(a.meta.dirty).toBe(true);
    expect(server.log).toEqual([]);

    a.online = true;
    await a.engine.sync(); // the `online` event
    expect(server.log).toEqual(['update']);
    expect(a.state).toMatchObject({ phase: 'idle', pending: false, message: null });
    const stored = parseAppData(server.rows.get(USER)?.data);
    expect(stored.ok && stored.data.goals.map((g) => g.id)).toEqual(['a', 'g2']);
  });

  it('treats a request that fails on the way as offline, and retries by itself', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.offline = true; // the browser still believes it is online
    a.edit(withGoal(a.data, 'g2'));
    await afterDebounce();
    expect(a.state).toMatchObject({ phase: 'offline', pending: true });
    expect(a.state.message).toBe('The sync service could not be reached.');
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'g2']);

    server.offline = false;
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(a.state).toMatchObject({ phase: 'idle', pending: false });
    const stored = parseAppData(server.rows.get(USER)?.data);
    expect(stored.ok && stored.data.goals.map((g) => g.id)).toEqual(['a', 'g2']);
  });

  it('survives closing the app offline: the change is still dirty and goes up on the next start', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.online = false;
    a.edit(withGoal(a.data, 'g2'));
    await afterDebounce();
    a.online = true;
    server.log = [];
    await a.restart();
    expect(server.log).toEqual(['update']);
    expect(a.state.phase).toBe('idle');
  });

  it('recognises its own upload if the app was closed before the reply arrived', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.edit(withGoal(a.data, 'g2'));
    server.beforeNextWrite = () => a.engine.stop(); // the tab closes while the request is in flight
    await afterDebounce();
    expect(a.meta.dirty).toBe(true); // the reply was never recorded
    await a.restart();
    expect(a.state).toMatchObject({ phase: 'idle', conflict: null });
    expect(a.meta).toMatchObject({ dirty: false, lastSyncedRemoteUpdatedAt: server.rows.get(USER)?.updated_at });
  });
});

describe('errors never lose local data', () => {
  it('shows a row-level-security rejection and keeps the plan on the device', async () => {
    const server = new FakeServer();
    server.rls = 'error';
    const a = device(server, planA());
    await a.engine.start();
    expect(a.state).toMatchObject({ phase: 'error', problem: 'permission' });
    expect(a.state.message).toMatch(/permission denied/);
    expect(a.data).toEqual(planA());
    expect(server.rows.size).toBe(0);
    expect(a.meta.lastSyncedRemoteUpdatedAt).toBeNull();

    // Fixed on the server: the retry uploads.
    server.rls = 'off';
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(a.state.phase).toBe('idle');
    expect(parseAppData(server.rows.get(USER)?.data)).toEqual({ ok: true, data: planA() });
  });

  it('reports an update that row-level security silently ignores, without looping', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    const stamp = server.rows.get(USER)?.updated_at;
    server.rls = 'silent';
    server.log = [];
    a.edit(withGoal(a.data, 'g2'));
    await afterDebounce();
    expect(server.log).toEqual(['update', 'select', 'update']);
    expect(a.state).toMatchObject({ phase: 'error', problem: 'other' });
    expect(a.state.message).toMatch(/did not accept the upload/);
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'g2']);
    expect(a.meta.dirty).toBe(true);
    expect(server.rows.get(USER)?.updated_at).toBe(stamp);
  });

  it('cannot see or write another account\'s row', async () => {
    const server = new FakeServer();
    server.put('someone-else', planB());
    const a = device(server, planA());
    await a.engine.start();
    expect(a.data).toEqual(planA());
    expect(parseAppData(server.rows.get('someone-else')?.data)).toEqual({ ok: true, data: planB() });
    expect(server.rows.get(USER)?.user_id).toBe(USER);
  });

  it('two devices creating the first copy at once: the second one sees the first, not an error', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    server.beforeNextWrite = () => {
      server.put(USER, planB()); // device B's insert lands first
    };
    await a.engine.start();
    expect(a.state.phase).toBe('conflict');
    expect(a.state.conflict?.reason).toBe('first-sync');
    expect(a.data).toEqual(planA());
    expect(parseAppData(server.rows.get(USER)?.data)).toEqual({ ok: true, data: planB() });
  });

  it('keeps working (in memory) when the browser blocks storage', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    a.storage.failWrites = true;
    await a.engine.start();
    expect(a.state.phase).toBe('idle');
    expect(server.log).toEqual(['select', 'insert']);
    a.data = withGoal(a.data, 'g2');
    a.engine.notifyLocalChange();
    await afterDebounce();
    expect(server.log).toEqual(['select', 'insert', 'update']);
    expect(a.state.phase).toBe('idle');
  });

  it('backs off between retries and stops retrying once stopped', async () => {
    const server = new FakeServer();
    server.offline = true;
    const a = device(server, planA());
    await a.engine.start();
    expect(a.state.phase).toBe('offline');
    server.offline = false;
    server.rls = 'error';
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(a.state.phase).toBe('error');
    const before = server.log.length;
    await vi.advanceTimersByTimeAsync(RETRY_MS); // second retry waits twice as long
    expect(server.log.length).toBe(before);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(server.log.length).toBeGreaterThan(before);
    a.engine.stop();
    const stopped = server.log.length;
    await vi.advanceTimersByTimeAsync(RETRY_MS * 20);
    expect(server.log.length).toBe(stopped);
  });
});

describe('delete synced copy', () => {
  it('deletes only the remote row and stops syncing', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.storage.setItem(STORAGE_KEY, JSON.stringify(a.data));
    a.edit(withGoal(a.data, 'g2')); // an upload is pending when the button is pressed
    const removed = await a.engine.deleteRemote();
    expect(removed).toEqual({ ok: true });
    expect(server.rows.size).toBe(0);
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'g2']);
    expect(a.storage.map.has(STORAGE_KEY)).toBe(true);
    expect(a.meta).toMatchObject({ lastSyncedRemoteUpdatedAt: null, userId: USER });
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS * 10);
    expect(server.rows.size).toBe(0); // the pending upload did not bring it back
    // Signing in again later is a first sync: this device uploads its plan.
    await a.restart();
    expect(parseAppData(server.rows.get(USER)?.data).ok).toBe(true);
  });

  it('carries on syncing, and says why, when the delete fails', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.offline = true;
    const removed = await a.engine.deleteRemote();
    expect(removed.ok).toBe(false);
    expect(server.rows.size).toBe(1);
    expect(a.state.phase).toBe('offline');
    server.offline = false;
    a.edit(withGoal(a.data, 'g2'));
    await afterDebounce();
    expect(a.state.phase).toBe('idle');
  });

  it('another signed-in device uploads its copy again afterwards', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    await a.engine.deleteRemote();
    await b.engine.sync();
    expect(parseAppData(server.rows.get(USER)?.data)).toEqual({ ok: true, data: planA() });
    expect(b.state.phase).toBe('idle');
  });
});

describe('bookkeeping stays apart from the plan', () => {
  it('writes only its own keys', async () => {
    const server = new FakeServer();
    server.put(USER, planB());
    const a = device(server, planA());
    await a.engine.start();
    await a.engine.resolveConflict('device');
    expect([...a.storage.map.keys()].sort()).toEqual([SYNC_META_KEY, SYNC_BACKUP_KEY].sort());
  });
});
