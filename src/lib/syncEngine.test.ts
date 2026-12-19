import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SCHEMA_VERSION, emptyData } from '../types';
import type { AppData } from '../types';
import { STORAGE_KEY, parseAppData } from './storage';
import type { StorageLike } from './storage';
import { MAX_BACKUPS, PUSH_DEBOUNCE_MS, RETRY_MS, SYNC_BACKUPS_KEY, SYNC_META_KEY, addBackup, fingerprint, noteLocalChange, readBackups, readMeta, writeMeta } from './sync';
import { CONFIRM_DELETED_MS, MAX_UNSTAMPED_WRITES, SyncEngine } from './syncEngine';
import { checkSession } from './syncRuntime';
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
  /** False: the `updated_at` trigger is missing, so an update leaves the timestamp as it was. */
  trigger = true;
  /** The next write is applied, but its reply is lost on the way back. */
  loseNextResponse = false;
  /** This many reads come back with no rows although the row exists (what a rejected session looks like). */
  emptyReads = 0;
  /** The body of every insert, as sent. */
  inserts: Record<string, unknown>[] = [];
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
        if (op === 'select' && server.emptyReads > 0) {
          server.emptyReads -= 1;
          return { data: single ? null : [], error: null, status: 200, statusText: 'OK' };
        }
        if (op === 'select') {
          const found = visible.filter(matches).map((r) => JSON.parse(JSON.stringify(r)) as Row);
          return { data: single ? found[0] ?? null : found, error: null, status: 200, statusText: 'OK' };
        }
        const lost = () => {
          if (!server.loseNextResponse) return null;
          server.loseNextResponse = false;
          return { data: null, error: { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' }, status: 0, statusText: '' };
        };
        if (op === 'insert') {
          server.inserts.push(payload);
          // `user_id` defaults to auth.uid(), as the column does.
          const userId = (payload.user_id as string | undefined) ?? authUid;
          if (server.rls !== 'off' || userId !== authUid) return denied;
          if (server.rows.has(userId)) {
            return { data: null, error: { message: 'duplicate key value violates unique constraint "planner_state_pkey"', code: '23505' }, status: 409, statusText: '' };
          }
          const row: Row = { user_id: userId, data: likeJsonb(JSON.parse(JSON.stringify(payload.data))), schema_version: (payload.schema_version as number | undefined) ?? 2, updated_at: server.stamp() };
          server.rows.set(userId, row);
          return lost() ?? { data: [{ updated_at: row.updated_at }], error: null, status: 201, statusText: '' };
        }
        if (op === 'update') {
          if (server.rls === 'error') return denied;
          const targets = server.rls === 'silent' ? [] : [...server.rows.values()].filter((r) => r.user_id === authUid).filter(matches);
          for (const row of targets) {
            if ('data' in payload) row.data = likeJsonb(JSON.parse(JSON.stringify(payload.data)));
            if ('schema_version' in payload) row.schema_version = payload.schema_version as number;
            if (server.trigger) row.updated_at = server.stamp();
          }
          return lost() ?? { data: targets.map((r) => ({ updated_at: r.updated_at })), error: null, status: 200, statusText: 'OK' };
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
    /** True: behave like the app, where an automatic replacement is only requested and confirmed later. */
    pendingApply: false,
    /** What the auth server says about the session when asked. */
    session: 'ok' as 'ok' | 'invalid' | 'unknown',
    sessionChecks: 0,
    waits: [] as number[],
    requested: [] as { next: AppData; expected: AppData }[],
    /** An edit made in the app: the plan changes, the provider notes it, the engine is told. */
    edit(next: AppData) {
      dev.change(next);
      dev.engine.notifyLocalChange(fingerprint(next));
    },
    /** The same, without telling the engine (what the app's own effect does first). */
    change(next: AppData) {
      dev.data = next;
      try {
        writeMeta(storage, noteLocalChange(readMeta(storage), fingerprint(next), `local-${++clock}`));
      } catch {
        // storage blocked
      }
    },
    get state() {
      return dev.engine.getState();
    },
    get meta() {
      return readMeta(storage);
    },
    get backups() {
      return readBackups(storage, parseAppData);
    },
    /** The most recent backup, or null. */
    get backup() {
      return readBackups(storage, parseAppData).at(-1) ?? null;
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
      applyRemote: (next, expected) => {
        if (dev.pendingApply && expected !== undefined) {
          dev.requested.push({ next, expected });
          return 'pending';
        }
        dev.data = next;
        return undefined;
      },
      parse: parseAppData,
      schemaVersion: SCHEMA_VERSION,
      isOnline: () => dev.online,
      now: () => `now-${++clock}`,
      onState: (state) => dev.states.push(state),
      checkSession: async () => {
        dev.sessionChecks += 1;
        return dev.session;
      },
      wait: async (ms) => {
        dev.waits.push(ms);
      },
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

  it('uploads without a client-chosen user_id: the server decides whose row it is', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    expect(server.inserts).toHaveLength(1);
    expect(Object.keys(server.inserts[0] ?? {}).sort()).toEqual(['data', 'schema_version']);
    expect(server.rows.get(USER)?.user_id).toBe(USER);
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
      a.change(withGoal(a.data, 'g3'));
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
    expect(a.state.message).toMatch(/press Reload on the “new version” notice/);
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
    expect(a.state.conflict?.synced?.changedAt).toBe(stampB);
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
    a.edit(withGoal(a.data, 'g2'));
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

  it('another signed-in device sees the copy is gone, stops, keeps its plan and does NOT upload it again (S4)', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    await a.engine.deleteRemote();
    expect(a.state).toMatchObject({ phase: 'ended', problem: 'deleted' });
    server.log = [];
    await b.engine.sync();
    expect(server.rows.size).toBe(0);
    expect(server.log).toEqual(['select', 'select']); // looked twice before believing it
    expect(b.data).toEqual(planA());
    expect(b.state).toMatchObject({ phase: 'ended', problem: 'deleted', pending: false });
    expect(b.state.message).toMatch(/deleted from another device/);
    expect(b.meta.lastSyncedRemoteUpdatedAt).toBeNull();
    // Nothing brings it back later either: no retry, no upload on further edits.
    b.edit(withGoal(b.data, 'later'));
    await vi.advanceTimersByTimeAsync(RETRY_MS * 20);
    expect(server.rows.size).toBe(0);
    expect(b.data.goals.map((g) => g.id)).toEqual(['a', 'later']);
  });

  it('a device with unsynced edits also stops instead of re-uploading', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    b.online = false;
    b.edit(withGoal(b.data, 'offline-b'));
    await afterDebounce();
    await a.engine.deleteRemote();
    b.online = true;
    await b.engine.sync();
    expect(server.rows.size).toBe(0);
    expect(b.state.phase).toBe('ended');
    expect(b.data.goals.map((g) => g.id)).toEqual(['a', 'offline-b']);
  });

  it('signing in again afterwards starts a new synced copy from that device', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    await a.engine.deleteRemote();
    await b.engine.sync();
    await b.restart(); // the user signs in again on B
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
    expect([...a.storage.map.keys()].sort()).toEqual([SYNC_META_KEY, SYNC_BACKUPS_KEY].sort());
  });
});

describe('B1: backups are a list, and nothing is ever dropped from it automatically', () => {
  async function diverge(a: ReturnType<typeof device>, b: ReturnType<typeof device>, tag: string) {
    a.online = false;
    a.edit(withGoal(a.data, `a-${tag}`));
    await afterDebounce();
    b.edit(withGoal(b.data, `b-${tag}`));
    await afterDebounce();
    a.online = true;
    await a.engine.sync();
    expect(a.state.phase).toBe('conflict');
  }
  const allBackedUp = (d: ReturnType<typeof device>) => d.backups.flatMap((x) => x.data.goals.map((g) => g.id));

  it('a second conflict adds a backup; the first one is still there', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    await diverge(a, b, '1');
    await a.engine.resolveConflict('synced');
    await diverge(a, b, '2');
    await a.engine.resolveConflict('synced');
    expect(a.backups).toHaveLength(2);
    expect(a.backups.map((x) => x.data.goals.map((g) => g.id))).toEqual([['a', 'a-1'], ['a', 'b-1', 'a-2']]);
    expect(a.backups.every((x) => x.reason === 'conflict' && x.source === 'device' && !x.exported)).toBe(true);
    expect(allBackedUp(a)).toContain('a-1');
  });

  it('choosing the synced version just before it is emptied elsewhere keeps both the device plan and the snapshot', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    await diverge(a, b, '1');
    // While A's question is open, the other device resets everything.
    b.edit(emptyData());
    await afterDebounce();
    expect(await a.engine.resolveConflict('synced')).toBe(true);
    // A now follows the emptied synced copy, and BOTH plans it held are in the backups.
    expect(a.data).toEqual(emptyData());
    expect(a.backups.map((x) => x.reason)).toEqual(['conflict', 'emptied']);
    expect(allBackedUp(a)).toEqual(expect.arrayContaining(['a-1', 'b-1']));
  });

  it('stops and asks when the list is full of unexported backups: a conflict choice changes nothing', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    for (let n = 0; n < MAX_BACKUPS; n++) {
      addBackup(a.storage, parseAppData, { savedAt: `t${n}`, source: 'device', reason: 'conflict', changedAt: null, data: withGoal(emptyData(), `old-${n}`) });
    }
    await diverge(a, b, '1');
    const remoteBefore = server.rows.get(USER)?.updated_at;
    expect(await a.engine.resolveConflict('synced')).toBe(false);
    expect(await a.engine.resolveConflict('device')).toBe(false);
    expect(a.state).toMatchObject({ phase: 'conflict', problem: 'backups-full' });
    expect(a.state.message).toMatch(/already 10 backups .* not been exported/);
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'a-1']);
    expect(server.rows.get(USER)?.updated_at).toBe(remoteBefore);
    expect(a.backups).toHaveLength(MAX_BACKUPS);
    expect(allBackedUp(a)).toEqual(Array.from({ length: MAX_BACKUPS }, (_, n) => `old-${n}`));
    // The user deletes one (or exports one): the choice then goes through.
    a.storage.setItem(SYNC_BACKUPS_KEY, JSON.stringify(a.backups.slice(1)));
    expect(await a.engine.resolveConflict('synced')).toBe(true);
    expect(a.backups).toHaveLength(MAX_BACKUPS);
    expect(allBackedUp(a)).toEqual(expect.arrayContaining(['a-1', 'old-1', 'old-9']));
  });

  it('stops and asks when the list is full and an emptied synced copy would clear the device', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    for (let n = 0; n < MAX_BACKUPS; n++) {
      addBackup(a.storage, parseAppData, { savedAt: `t${n}`, source: 'device', reason: 'conflict', changedAt: null, data: withGoal(emptyData(), `old-${n}`) });
    }
    server.put(USER, emptyData());
    await a.engine.sync();
    expect(a.data).toEqual(planA());
    expect(a.state).toMatchObject({ phase: 'error', problem: 'backups-full' });
    expect(a.backups).toHaveLength(MAX_BACKUPS);
    await vi.advanceTimersByTimeAsync(RETRY_MS * 4); // it does not keep trying by itself
    expect(a.data).toEqual(planA());
  });
});

describe('B2: an empty plan nobody made empty is never uploaded', () => {
  it('a synced device whose plan failed to load (so it starts empty) takes the synced copy back; the synced copy is untouched', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.edit(withGoal(a.data, 'keep2'));
    await afterDebounce();
    const stamp = server.rows.get(USER)?.updated_at;
    // Reload: the stored plan was unreadable, the store came up empty, nobody did anything.
    a.engine.stop();
    a.data = emptyData();
    server.log = [];
    await a.restart();
    expect(server.rows.get(USER)?.updated_at).toBe(stamp);
    expect(server.log).toEqual(['select']);
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'keep2']);
    expect(a.state.phase).toBe('idle');
  });

  it('the same when unsynced edits were flagged before the plan was lost: the flag describes another plan', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.online = false;
    a.edit(withGoal(a.data, 'unsynced'));
    await afterDebounce();
    expect(a.meta.dirty).toBe(true);
    const stamp = server.rows.get(USER)?.updated_at;
    a.engine.stop();
    a.data = emptyData();
    a.online = true;
    await a.restart();
    expect(server.rows.get(USER)?.updated_at).toBe(stamp);
    expect(a.data).toEqual(planA());
  });

  it('a plan with content that differs for no recorded reason is not uploaded either: it asks', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    const stamp = server.rows.get(USER)?.updated_at;
    a.engine.stop();
    a.data = planB(); // e.g. written by another build, or the bookkeeping was lost
    await a.restart();
    expect(a.state.phase).toBe('conflict');
    expect(a.state.conflict?.reason).toBe('device-differs');
    expect(server.rows.get(USER)?.updated_at).toBe(stamp);
    expect(a.data).toEqual(planB());
  });

  it('a reset done by the user on this device is still sent (the explicit case)', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.edit(emptyData());
    await afterDebounce();
    expect(parseAppData(server.rows.get(USER)?.data)).toEqual({ ok: true, data: emptyData() });
    expect(a.state.phase).toBe('idle');
  });

  it('after an unreadable plan, resuming sync asks before a plan made since replaces the synced copy', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    const stamp = server.rows.get(USER)?.updated_at;
    a.engine.stop();
    // The app came up empty, the user added a goal while sync was held, then pressed "Resume sync".
    a.data = emptyData();
    a.change(withGoal(emptyData(), 'made-during-hold'));
    writeMeta(a.storage, { ...a.meta, hold: null, ask: 'unreadable' });
    await a.restart();
    expect(a.state.phase).toBe('conflict');
    expect(a.state.conflict?.reason).toBe('local-unreadable');
    expect(server.rows.get(USER)?.updated_at).toBe(stamp);
    expect(await a.engine.resolveConflict('synced')).toBe(true);
    expect(a.data).toEqual(planA());
    expect(a.backup?.data.goals.map((g) => g.id)).toEqual(['made-during-hold']);
    expect(a.meta.ask).toBeNull();
  });

  it('after an unreadable plan, resuming with the device still empty simply takes the synced copy', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.engine.stop();
    a.data = emptyData();
    writeMeta(a.storage, { ...a.meta, ask: 'unreadable' });
    await a.restart();
    expect(a.data).toEqual(planA());
    expect(a.meta.ask).toBeNull();
  });
});

describe('S1: a plan synced by another account is never moved without asking', () => {
  async function switched(remoteForB: AppData | null) {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start(); // account USER syncs planA from this browser
    a.engine.stop();
    if (remoteForB) server.put('user-2', remoteForB);
    const states: EngineState[] = [];
    const b = new SyncEngine({
      remote: supabaseRemote(server.client('user-2'), 'user-2'), userId: 'user-2', storage: a.storage,
      getData: () => a.data, applyRemote: (next) => { a.data = next; }, parse: parseAppData, schemaVersion: SCHEMA_VERSION,
      isOnline: () => true, now: () => `now-${++clock}`, onState: (state) => states.push(state),
    });
    await b.start();
    return { server, a, b };
  }

  it('account with no synced copy: asks, uploads nothing, and leaves the other account\'s bookkeeping alone', async () => {
    const { server, a, b } = await switched(null);
    expect(b.getState().phase).toBe('conflict');
    expect(b.getState().conflict).toMatchObject({ reason: 'other-account', device: { counts: { goals: 1 } }, synced: null });
    expect(server.rows.has('user-2')).toBe(false);
    expect(a.data).toEqual(planA());
    expect(a.meta.userId).toBe(USER); // "keep this device local and sign out" needs nothing undone
    await b.sync();
    expect(server.rows.has('user-2')).toBe(false);
  });

  it('"Upload it to this account" uploads; nothing needed backing up', async () => {
    const { server, a, b } = await switched(null);
    expect(await b.resolveConflict('device')).toBe(true);
    expect(parseAppData(server.rows.get('user-2')?.data)).toEqual({ ok: true, data: planA() });
    expect(a.meta.userId).toBe('user-2');
    expect(b.getState().phase).toBe('idle');
    expect(a.backups).toEqual([]);
  });

  it('"Start from this account\'s synced copy" with none: the device starts empty and the plan is backed up', async () => {
    const { server, a, b } = await switched(null);
    expect(await b.resolveConflict('synced')).toBe(true);
    expect(a.data).toEqual(emptyData());
    expect(a.backups).toHaveLength(1);
    expect(a.backup).toMatchObject({ source: 'device', reason: 'account', data: planA() });
    expect(server.rows.has('user-2')).toBe(false);
    expect(parseAppData(server.rows.get(USER)?.data)).toEqual({ ok: true, data: planA() });
  });

  it('account with its own synced copy: asks; each choice backs up the other side', async () => {
    const one = await switched(planB());
    expect(one.b.getState().conflict).toMatchObject({ reason: 'other-account', synced: { counts: { goals: 1, races: 1 } } });
    expect(await one.b.resolveConflict('synced')).toBe(true);
    expect(one.a.data).toEqual(planB());
    expect(one.a.backup).toMatchObject({ source: 'device', reason: 'account', data: planA() });
    expect(parseAppData(one.server.rows.get(USER)?.data)).toEqual({ ok: true, data: planA() });

    const two = await switched(planB());
    expect(await two.b.resolveConflict('device')).toBe(true);
    expect(parseAppData(two.server.rows.get('user-2')?.data)).toEqual({ ok: true, data: planA() });
    expect(two.a.backup).toMatchObject({ source: 'synced', reason: 'account', data: planB() });
  });

  it('signing back in as the first account afterwards asks again rather than mixing the two', async () => {
    const { server, a, b } = await switched(planB());
    await b.resolveConflict('synced');
    b.stop();
    await a.restart(); // USER signs in again; the device now holds user-2's plan
    expect(a.state.conflict?.reason).toBe('other-account');
    expect(parseAppData(server.rows.get(USER)?.data)).toEqual({ ok: true, data: planA() });
    expect(a.data).toEqual(planB());
  });

  it('is not asked when both accounts hold the very same plan, or when the device is empty', async () => {
    const same = await switched(planA());
    expect(same.b.getState().phase).toBe('idle');
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.engine.stop();
    a.data = emptyData();
    server.put('user-2', planB());
    const b = new SyncEngine({
      remote: supabaseRemote(server.client('user-2'), 'user-2'), userId: 'user-2', storage: a.storage,
      getData: () => a.data, applyRemote: (next) => { a.data = next; }, parse: parseAppData, schemaVersion: SCHEMA_VERSION,
      isOnline: () => true, now: () => 'now', onState: () => undefined,
    });
    await b.start();
    expect(a.data).toEqual(planB());
  });
});

describe('S2: a missing updated_at trigger is noticed', () => {
  it('an upload whose timestamp did not move is an error, never "Synced"', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.trigger = false;
    a.edit(withGoal(a.data, 'g2'));
    const from = a.states.length;
    await afterDebounce();
    expect(a.state).toMatchObject({ phase: 'error', problem: 'other', pending: true });
    expect(a.state.message).toMatch(/not recording when the synced copy changes/);
    expect(a.meta.dirty).toBe(true);
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'g2']);
    expect(a.states.slice(from).some((st) => st.phase === 'idle')).toBe(false);
  });

  it('a second device in that situation is not told it is synced either', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const b = device(server);
    await a.engine.start();
    await b.engine.start();
    server.trigger = false;
    a.edit(withGoal(a.data, 'from-a'));
    await afterDebounce();
    b.edit(withGoal(b.data, 'from-b'));
    await afterDebounce();
    expect(a.state.phase).toBe('error');
    expect(b.state.phase).toBe('error');
  });
});

describe('a lost reply is recognised as this device\'s own upload', () => {
  it('lost reply, then another edit: no conflict against itself', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.loseNextResponse = true;
    a.edit(withGoal(a.data, 'two'));
    await afterDebounce();
    expect(a.state.phase).toBe('offline');
    a.edit(withGoal(a.data, 'three'));
    await afterDebounce();
    expect(a.state).toMatchObject({ phase: 'idle', conflict: null });
    const stored = parseAppData(server.rows.get(USER)?.data);
    expect(stored.ok && stored.data.goals.map((g) => g.id)).toEqual(['a', 'two', 'three']);
    expect(a.backups).toEqual([]);
  });

  it('lost reply to the very first upload, then another edit', async () => {
    const server = new FakeServer();
    server.loseNextResponse = true;
    const a = device(server, planA());
    await a.engine.start();
    expect(a.state.phase).toBe('offline');
    a.edit(withGoal(a.data, 'two'));
    await afterDebounce();
    expect(a.state).toMatchObject({ phase: 'idle', conflict: null });
    const stored = parseAppData(server.rows.get(USER)?.data);
    expect(stored.ok && stored.data.goals.map((g) => g.id)).toEqual(['a', 'two']);
  });

  it('but a real change from another device after the lost reply is still a conflict', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.loseNextResponse = true;
    a.edit(withGoal(a.data, 'two'));
    await afterDebounce();
    server.put(USER, planB());
    a.edit(withGoal(a.data, 'three'));
    await afterDebounce();
    expect(a.state.phase).toBe('conflict');
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'two', 'three']);
  });
});

describe('an automatic pull is only recorded once the app has really replaced the plan', () => {
  it('records the sync when the app confirms', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.pendingApply = true;
    const stamp = server.put(USER, planB());
    await a.engine.sync();
    expect(a.requested).toHaveLength(1);
    expect(a.requested[0]?.expected).toBe(a.data); // the exact plan the decision was based on
    expect(a.meta.lastSyncedRemoteUpdatedAt).not.toBe(stamp);
    expect(a.state.phase).toBe('syncing');
    a.data = a.requested[0]?.next ?? a.data;
    expect(a.engine.confirmApplied(fingerprint(a.data))).toBe(true);
    expect(a.meta).toMatchObject({ lastSyncedRemoteUpdatedAt: stamp, dirty: false });
    expect(a.state.phase).toBe('idle');
  });

  it('an action that landed first wins: the pull is not recorded, the edit is not lost, and the next sync asks', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    a.pendingApply = true;
    const stamp = server.put(USER, planB());
    await a.engine.sync();
    // The store refused the replacement because the user's action changed the plan first.
    a.edit(withGoal(planA(), 'typed-at-that-instant'));
    expect(a.engine.confirmApplied(fingerprint(planB()))).toBe(false);
    await afterDebounce();
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'typed-at-that-instant']);
    expect(a.state.phase).toBe('conflict');
    expect(a.state.conflict?.reason).toBe('both-changed');
    expect(server.rows.get(USER)?.updated_at).toBe(stamp);
    expect(parseAppData(server.rows.get(USER)?.data)).toEqual({ ok: true, data: planB() });
  });
});

describe('a synced copy that shares nothing with the plan on a clean device', () => {
  it('copy deleted on one device and started afresh from another: a third, clean device keeps its plan as a backup when it follows', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    const c = device(server);
    await a.engine.start();
    await c.engine.start();
    c.edit(withGoal(c.data, 'only-c-has-this-now'));
    await afterDebounce();
    await a.engine.sync();
    await a.engine.deleteRemote(); // the user deletes the synced copy on A
    const b = device(server, planB()); // and signs in on a device with a different plan
    await b.engine.start();
    // C never saw the copy missing: to it this is just a changed copy, and it has no changes of its own.
    await c.engine.sync();
    expect(c.data).toEqual(planB());
    expect(c.backups).toHaveLength(1);
    expect(c.backup).toMatchObject({ source: 'device', reason: 'unrelated' });
    expect(c.backup?.data.goals.map((g) => g.id)).toEqual(['a', 'only-c-has-this-now']);
  });

  it('an ordinary newer version (some goals kept) is followed without a backup', async () => {
    const server = new FakeServer();
    const a = device(server, withGoal(planA(), 'second'));
    const c = device(server);
    await a.engine.start();
    await c.engine.start();
    a.edit({ ...a.data, goals: a.data.goals.slice(1) }); // one goal deleted on A
    await afterDebounce();
    await c.engine.sync();
    expect(c.data.goals.map((g) => g.id)).toEqual(['second']);
    expect(c.backups).toEqual([]);
  });
});

describe('N1: recognising its own upload never switches off ask-first mode', () => {
  it('lost upload of P, plan then lost, new plan Q, Resume: Q is NOT uploaded over P; the user is asked', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    // Upload of P = planA + p: it lands, the reply does not.
    server.loseNextResponse = true;
    a.edit(withGoal(a.data, 'p'));
    await afterDebounce();
    const stampP = server.rows.get(USER)?.updated_at;
    const stored = parseAppData(server.rows.get(USER)?.data);
    expect(stored.ok && stored.data.goals.map((g) => g.id)).toEqual(['a', 'p']);
    // The stored plan becomes unreadable; the user makes a new plan Q during the hold and presses Resume.
    a.engine.stop();
    a.data = emptyData();
    const q = withGoal(emptyData(), 'q');
    a.change(q);
    writeMeta(a.storage, { ...a.meta, hold: null, ask: 'unreadable' });
    await a.restart();
    expect(a.state.phase).toBe('conflict');
    expect(a.state.conflict?.reason).toBe('local-unreadable');
    expect(server.rows.get(USER)?.updated_at).toBe(stampP);
    expect(a.meta.ask).toBe('unreadable');
    // Either answer leaves the other plan in the backups.
    expect(await a.engine.resolveConflict('device')).toBe(true);
    expect(a.backup?.data.goals.map((g) => g.id)).toEqual(['a', 'p']);
    expect(parseAppData(server.rows.get(USER)?.data)).toEqual({ ok: true, data: q });
  });
});

describe('N3: "deleted elsewhere" is only concluded after checking the sign-in and looking twice', () => {
  it('one empty read with the row intact does not end sync', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.emptyReads = 1;
    server.log = [];
    await a.engine.sync();
    expect(a.state.phase).toBe('idle');
    expect(a.sessionChecks).toBe(1);
    expect(a.waits).toEqual([CONFIRM_DELETED_MS]);
    expect(server.log).toEqual(['select', 'select', 'select']); // empty, the second look, then the rule on what is there
    expect(server.rows.size).toBe(1);
    expect(a.meta.lastSyncedRemoteUpdatedAt).toBe(server.rows.get(USER)?.updated_at);
  });

  it('a rejected session is a sync error, not "deleted": nothing ends, nothing is reset', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    const stamp = a.meta.lastSyncedRemoteUpdatedAt;
    server.emptyReads = 99; // every read is empty, as with a session the database does not accept
    a.session = 'invalid';
    await a.engine.sync();
    expect(a.state).toMatchObject({ phase: 'error', problem: 'auth' });
    expect(a.state.message).toMatch(/sign-in could not be confirmed/);
    expect(a.meta.lastSyncedRemoteUpdatedAt).toBe(stamp);
    expect(a.data).toEqual(planA());
    expect(server.rows.size).toBe(1);
  });

  it('when the session cannot be checked (offline) it waits and tries again later', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.emptyReads = 1;
    a.session = 'unknown';
    await a.engine.sync();
    expect(a.state.phase).toBe('offline');
    a.session = 'ok';
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(a.state.phase).toBe('idle');
  });

  it('a copy that really is gone ends sync, after both checks', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.rows.clear();
    await a.engine.sync();
    expect(a.state).toMatchObject({ phase: 'ended', problem: 'deleted' });
    expect(a.sessionChecks).toBe(1);
    expect(a.waits).toEqual([CONFIRM_DELETED_MS]);
  });

  it('checkSession reads the auth server\'s answer', async () => {
    const client = (result: unknown) => ({ auth: { getUser: async () => result } }) as unknown as Parameters<typeof checkSession>[0];
    expect(await checkSession(client({ data: { user: { id: USER } }, error: null }), USER)).toBe('ok');
    expect(await checkSession(client({ data: { user: { id: 'someone-else' } }, error: null }), USER)).toBe('invalid');
    expect(await checkSession(client({ data: { user: null }, error: { name: 'AuthApiError', status: 403, message: 'bad jwt' } }), USER)).toBe('invalid');
    expect(await checkSession(client({ data: { user: null }, error: { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' } }), USER)).toBe('unknown');
    const throwing = { auth: { getUser: async () => { throw new Error('boom'); } } } as unknown as Parameters<typeof checkSession>[0];
    expect(await checkSession(throwing, USER)).toBe('unknown');
  });
});

describe('after an upload that did not move updated_at, sync backs off and then stops writing', () => {
  it('a few backed-off retries, then nothing until "Sync now"; edits and wake-ups do not write', async () => {
    const server = new FakeServer();
    const a = device(server, planA());
    await a.engine.start();
    server.trigger = false;
    server.log = [];
    const writes = () => server.log.filter((op) => op === 'update').length;
    a.edit(withGoal(a.data, 'g2'));
    await afterDebounce();
    expect(writes()).toBe(1);
    // A wake-up and another edit in the meantime do not cause another write.
    await a.engine.sync();
    a.edit(withGoal(a.data, 'g3'));
    await afterDebounce();
    expect(writes()).toBe(1);
    // The retries are spaced out and limited.
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(writes()).toBe(2);
    await vi.advanceTimersByTimeAsync(RETRY_MS * 2);
    expect(writes()).toBe(MAX_UNSTAMPED_WRITES);
    expect(a.state.phase).toBe('error');
    expect(a.state.message).toMatch(/stopped trying; press “Sync now”/);
    await vi.advanceTimersByTimeAsync(RETRY_MS * 100);
    await a.engine.sync();
    expect(writes()).toBe(MAX_UNSTAMPED_WRITES);
    // The user asks: one more attempt. Once the service stamps again, it is synced.
    server.trigger = true;
    await a.engine.syncNow();
    expect(writes()).toBe(MAX_UNSTAMPED_WRITES + 1);
    expect(a.state.phase).toBe('idle');
    expect(a.data.goals.map((g) => g.id)).toEqual(['a', 'g2', 'g3']);
  });
});

describe('schema 3 upgrade (no data change from 2)', () => {
  const v2doc = { version: 2, goals: [{ id: 'g1', title: 'TEST: run 3 times a week', deadline: '2027-03-31' }], races: [], checkIns: [], settings: { birthday: null, campsSeen: 0 } };

  it('fingerprints a plan the same at schema 2 and 3, and matches what a schema-2 build saved', () => {
    // Computed by the schema-2 build (commit 973b5d4) for this exact document.
    const legacy = '1falbraym2o.4i';
    expect(fingerprint(v2doc)).toBe(legacy);
    expect(fingerprint({ ...v2doc, version: 3 })).toBe(legacy);
    expect(fingerprint({ ...v2doc, version: 3, goals: [] })).not.toBe(legacy);
  });

  it('a device that synced under schema 2 neither asks, backs up nor uploads after the upgrade', async () => {
    const server = new FakeServer();
    const plan = withGoal(withGoal(emptyData(), 'g1'), 'g2');
    const asV2 = { ...plan, version: 2 };
    const stamp = server.put(USER, asV2, 2);
    const parsed = parseAppData(asV2);
    expect(parsed.ok).toBe(true);
    const local = (parsed as { ok: true; data: AppData }).data;
    expect(local.version).toBe(3);
    const a = device(server, local);
    // The bookkeeping exactly as a schema-2 build left it after syncing that row.
    writeMeta(a.storage, { ...readMeta(a.storage), userId: USER, lastSyncedRemoteUpdatedAt: stamp, syncedFingerprint: fingerprint(asV2) });
    await a.engine.start();
    expect(server.log).toEqual(['select']);
    expect(a.state).toMatchObject({ phase: 'idle', pending: false, message: null });
    expect(a.backups).toEqual([]);
    expect(a.data).toEqual(local);
    expect(server.rows.get(USER)).toMatchObject({ updated_at: stamp, schema_version: 2 });
  });

  it('an edit made under schema 2 that had not uploaded yet still uploads after the upgrade, without asking', async () => {
    const server = new FakeServer();
    const syncedV2 = { ...withGoal(emptyData(), 'g1'), version: 2 };
    const stamp = server.put(USER, syncedV2, 2);
    const editedV2 = { ...withGoal(withGoal(emptyData(), 'g1'), 'offline-edit'), version: 2 };
    const local = (parseAppData(editedV2) as { ok: true; data: AppData }).data;
    const a = device(server, local);
    // A schema-2 build synced, then recorded an edit it never managed to send.
    const meta = { ...readMeta(a.storage), userId: USER, lastSyncedRemoteUpdatedAt: stamp, syncedFingerprint: fingerprint(syncedV2) };
    writeMeta(a.storage, noteLocalChange(meta, fingerprint(editedV2), 'local-old'));
    await a.engine.start();
    expect(a.state.phase).not.toBe('ask');
    expect(a.backups).toEqual([]);
    const row = server.rows.get(USER)!;
    expect((parseAppData(row.data) as { ok: true; data: AppData }).data.goals.map((g) => g.id)).toEqual(['g1', 'offline-edit']);
    expect(row.schema_version).toBe(3);
  });

  it('the next real edit uploads at schema 3, which a schema-2 build then refuses', async () => {
    const server = new FakeServer();
    const asV2 = { ...withGoal(emptyData(), 'g1'), version: 2 };
    const stamp = server.put(USER, asV2, 2);
    const local = (parseAppData(asV2) as { ok: true; data: AppData }).data;
    const a = device(server, local);
    writeMeta(a.storage, { ...readMeta(a.storage), userId: USER, lastSyncedRemoteUpdatedAt: stamp, syncedFingerprint: fingerprint(asV2) });
    await a.engine.start();
    a.edit(withGoal(local, 'g2'));
    await afterDebounce();
    const row = server.rows.get(USER)!;
    expect(row.schema_version).toBe(3);
    expect((row.data as { version: number }).version).toBe(3);
    // An old build's parser: anything above 2 is refused with nothing changed.
    expect(SCHEMA_VERSION).toBe(3);
    expect(row.schema_version > 2).toBe(true);
  });
});
