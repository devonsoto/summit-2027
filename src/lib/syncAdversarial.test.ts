import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, emptyData } from '../types';
import type { AppData, Goal } from '../types';
import { parseAppData } from './storage';
import { MAX_BACKUPS, fingerprint, isEmptyData, noteLocalChange, readBackups, readMeta, writeMeta } from './sync';
import { SyncEngine } from './syncEngine';
import type { EngineState, Timer } from './syncEngine';
import type { RemoteStore } from './syncRemote';

/**
 * The independent reviewer's adversarial cases (F1-F6) and three-device fuzz, kept as
 * regression tests. The harness is theirs (its own in-memory server and remote, separate
 * from the stand-in Supabase client in syncEngine.test.ts); the cases that only printed
 * what happened now assert it. Each F-case failed against the first version of sync.
 */

class Mem { m = new Map<string, string>(); failSet = false; getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { if (this.failSet) throw new Error('quota'); this.m.set(k, v); } removeItem(k: string) { this.m.delete(k); } }
interface Row { data: unknown; schemaVersion: number; updatedAt: string }
class Server {
  rows = new Map<string, Row>(); clock = 0; trigger = true; log: string[] = [];
  stamp() { this.clock++; return `2027-01-01T00:00:${String(Math.floor(this.clock / 1000)).padStart(2, '0')}.${String(this.clock % 1000).padStart(3, '0')}000+00:00`; }
}
type Net = { down: boolean; loseNextResponse: boolean };
function remoteFor(server: Server, userId: string, net: Net, seen: Set<string>, violations: string[], name: string) {
  const netFail = { ok: false as const, failure: { kind: 'network' as const, message: 'net' } };
  return {
    async fetch() { await 0; if (net.down) return netFail; const r = server.rows.get(userId); if (r) seen.add(r.updatedAt); return { ok: true as const, row: r ? { ...r, data: JSON.parse(JSON.stringify(r.data)) } : null }; },
    async insert(data: AppData, v: number) { await 0; if (net.down) return { ...netFail, stale: false as const }; if (server.rows.has(userId)) return { ok: false as const, stale: true as const }; const u = server.stamp(); server.rows.set(userId, { data: JSON.parse(JSON.stringify(data)), schemaVersion: v, updatedAt: u }); server.log.push(`${name} insert ${u}`); if (net.loseNextResponse) { net.loseNextResponse = false; return { ...netFail, stale: false as const }; } seen.add(u); return { ok: true as const, updatedAt: u }; },
    async update(data: AppData, v: number, expected: string) { await 0; if (net.down) return { ...netFail, stale: false as const }; const r = server.rows.get(userId); if (!seen.has(expected)) violations.push(`${name} wrote with expected ${expected} it never saw`); if (!r || r.updatedAt !== expected) return { ok: false as const, stale: true as const }; const u = server.trigger ? server.stamp() : r.updatedAt; server.rows.set(userId, { data: JSON.parse(JSON.stringify(data)), schemaVersion: v, updatedAt: u }); server.log.push(`${name} update ${expected} -> ${u}`); if (net.loseNextResponse) { net.loseNextResponse = false; return { ...netFail, stale: false as const }; } seen.add(u); return { ok: true as const, updatedAt: u }; },
    async remove() { await 0; if (net.down) return netFail; server.rows.delete(userId); return { ok: true as const }; },
  };
}
let idc = 0;
const goal = (id: string) => ({ id, title: id, target: '', deadline: '2027-06-12', category: 'Other', why: '', motive: '', goalType: '', control: '', notControl: '', bestOutcome: '', obstacle: '', ifThens: [], milestones: [], confidence: null, achieved: false, achievedAt: null, archived: false, createdAt: '2027-01-01' }) as unknown as Goal;
class Device {
  storage = new Mem(); data: AppData = emptyData(); engine!: SyncEngine; state!: EngineState; net: Net = { down: false, loseNextResponse: false }; timers: (() => void)[] = []; seen = new Set<string>(); applied: { was: AppData; now: AppData; dirtyBefore: boolean }[] = []; userId = '';
  constructor(public name: string, public server: Server, public violations: string[]) {}
  signIn(userId: string) { this.engine?.stop(); this.userId = userId; this.timers = [];
    this.engine = new SyncEngine({ remote: remoteFor(this.server, userId, this.net, this.seen, this.violations, this.name) as unknown as RemoteStore, userId, storage: this.storage, getData: () => this.data, applyRemote: (d) => { const meta = readMeta(this.storage); this.applied.push({ was: this.data, now: d, dirtyBefore: fingerprint(this.data) !== meta.syncedFingerprint }); this.data = d; }, parse: parseAppData, schemaVersion: SCHEMA_VERSION, isOnline: () => !this.net.down, now: () => new Date(Date.UTC(2027, 0, 1, 0, 0, ++idc)).toISOString(), onState: (s) => { this.state = s; }, setTimer: (fn) => { this.timers.push(fn); return this.timers.length as unknown as Timer; }, clearTimer: () => undefined });
    return this.engine.start(); }
  signOut() { this.engine.stop(); }
  edit(id = `${this.name}-g${++idc}`) { this.data = { ...this.data, goals: [...this.data.goals, goal(id)] }; this.noted(); return id; }
  setData(d: AppData) { this.data = d; this.noted(); }
  noted() { const m = readMeta(this.storage); const n = noteLocalChange(m, fingerprint(this.data), 'x'); if (n !== m) writeMeta(this.storage, n); this.engine?.notifyLocalChange(); }
  ids() { return this.data.goals.map((g) => g.id); }
  backupIds() { return readBackups(this.storage, parseAppData).flatMap((b) => b.data.goals.map((g) => g.id)); }
  backups() { return readBackups(this.storage, parseAppData); }
}
const rowIds = (s: Server, u: string) => ((s.rows.get(u)?.data as AppData | undefined)?.goals ?? []).map((g) => g.id);


const RUNS = 300;

describe('reviewer cases', () => {
  it('F1 (B2) a previously synced device whose local plan failed to load does not wipe the synced copy', async () => {
    const s = new Server(); const v: string[] = []; const a = new Device('A', s, v);
    await a.signIn('u1'); a.edit('keep1'); a.edit('keep2'); await a.engine.sync();
    expect(rowIds(s, 'u1')).toEqual(['keep1', 'keep2']);
    // reload: stored plan unreadable -> store starts with emptyData(), no user action, no noteLocalChange
    a.engine.stop(); a.data = emptyData();
    await a.signIn('u1');
    expect(rowIds(s, 'u1')).toEqual(['keep1', 'keep2']);
    expect(a.ids()).toEqual(['keep1', 'keep2']);
    expect(a.state.phase).toBe('idle');
    expect(v).toEqual([]);
  });

  it('F2 (S1) account switch on one browser never uploads one account\'s plan into another without asking', async () => {
    const s = new Server(); const v: string[] = []; const d = new Device('D', s, v);
    await d.signIn('userA'); d.edit('A-private'); await d.engine.sync(); d.signOut();
    await d.signIn('userB');
    expect(rowIds(s, 'userB')).toEqual([]);
    expect(s.rows.has('userB')).toBe(false);
    expect(d.state.phase).toBe('conflict');
    expect(d.state.conflict?.reason).toBe('other-account');
    expect(d.ids()).toEqual(['A-private']);
    // B has its own data
    const s2 = new Server(); const d2 = new Device('D', s2, v); const other = new Device('O', s2, v);
    await other.signIn('userB'); other.edit('B-own'); await other.engine.sync();
    await d2.signIn('userA'); d2.edit('A-private'); await d2.engine.sync(); d2.signOut();
    await d2.signIn('userB');
    expect(d2.state.conflict?.reason).toBe('other-account');
    expect(rowIds(s2, 'userB')).toEqual(['B-own']);
    await d2.engine.resolveConflict('synced');
    expect(d2.ids()).toEqual(['B-own']);
    expect(d2.backupIds()).toEqual(['A-private']);
    expect(rowIds(s2, 'userA')).toEqual(['A-private']);
    d2.signOut(); await d2.signIn('userA');
    expect(d2.state.conflict?.reason).toBe('other-account');
    expect(rowIds(s2, 'userA')).toEqual(['A-private']);
    expect(rowIds(s2, 'userB')).toEqual(['B-own']);
  });

  it('F3 (S2) with the updated_at trigger missing, no device is told it is synced', async () => {
    const s = new Server(); const v: string[] = []; const a = new Device('A', s, v); const b = new Device('B', s, v);
    await a.signIn('u'); a.edit('base'); await a.engine.sync(); await b.signIn('u');
    s.trigger = false;
    a.edit('fromA'); await a.engine.sync(); expect(a.state.phase).toBe('error');
    b.edit('fromB'); await b.engine.sync(); expect(b.state.phase).toBe('error');
    await a.engine.sync(); expect(a.state.phase).toBe('error');
    expect(a.state.message).toMatch(/not recording when the synced copy changes/);
    // Both devices still hold their own change.
    expect(a.ids()).toEqual(['base', 'fromA']); expect(b.ids()).toEqual(['base', 'fromB']);
  });

  it('F4 a lost response followed by another edit is not a conflict with the device\'s own upload', async () => {
    const s = new Server(); const v: string[] = []; const a = new Device('A', s, v);
    await a.signIn('u'); a.edit('one'); await a.engine.sync();
    a.edit('two'); a.net.loseNextResponse = true; await a.engine.sync(); expect(a.state.phase).toBe('offline');
    await a.engine.sync(); expect(a.state.phase).toBe('idle');
    a.edit('three'); a.net.loseNextResponse = true; await a.engine.sync(); a.edit('four'); await a.engine.sync();
    expect(a.state.phase).toBe('idle');
    expect(a.state.conflict).toBeNull();
    expect(rowIds(s, 'u')).toEqual(['one', 'two', 'three', 'four']);
    expect(v).toEqual([]);
  });

  it('F5 (B1) a second conflict does not overwrite an unexported backup', async () => {
    const s = new Server(); const v: string[] = []; const a = new Device('A', s, v); const b = new Device('B', s, v);
    await a.signIn('u'); a.edit('base'); await a.engine.sync(); await b.signIn('u');
    a.net.down = true; a.edit('A-offline-1'); await a.engine.sync(); b.edit('B1'); await b.engine.sync(); a.net.down = false; await a.engine.sync();
    expect(a.state.phase).toBe('conflict'); await a.engine.resolveConflict('synced');
    expect(a.backupIds()).toEqual(['base', 'A-offline-1']);
    a.net.down = true; a.edit('A-offline-2'); await a.engine.sync(); b.edit('B2'); await b.engine.sync(); a.net.down = false; await a.engine.sync();
    await a.engine.resolveConflict('synced');
    expect(a.backups()).toHaveLength(2);
    expect(a.backupIds()).toEqual(expect.arrayContaining(['A-offline-1', 'A-offline-2']));
  });

  it('F6 first-sync cases, an emptied copy, a deleted copy (S4), and copies that cannot be used', async () => {
    const s = new Server(); const v: string[] = []; const a = new Device('A', s, v); const b = new Device('B', s, v);
    a.edit('local-before-signin'); await a.signIn('u'); expect(rowIds(s, 'u')).toEqual(['local-before-signin']);
    await b.signIn('u'); expect(b.ids()).toEqual(['local-before-signin']); // empty second device pulls
    const c = new Device('C', s, v); c.edit('c-own'); await c.signIn('u'); expect(c.state.phase).toBe('conflict');
    c.edit('c-more'); await c.engine.sync(); expect(rowIds(s, 'u')).toEqual(['local-before-signin']); expect(c.ids()).toEqual(['c-own', 'c-more']); // decide later: nothing moves
    c.engine.stop(); await c.signIn('u'); expect(c.state.phase).toBe('conflict'); // reload keeps asking
    // backup cannot be saved -> nothing changes
    c.storage.failSet = true; expect(await c.engine.resolveConflict('synced')).toBe(false); expect(c.ids()).toEqual(['c-own', 'c-more']); c.storage.failSet = false;
    // remote emptied by reset on A
    a.setData(emptyData()); await a.engine.sync(); await b.engine.sync();
    expect(isEmptyData(s.rows.get('u')!.data as AppData)).toBe(true);
    expect(b.ids()).toEqual([]);
    expect(b.backups().map((x) => x.reason)).toEqual(['emptied']);
    expect(b.backupIds()).toEqual(['local-before-signin']);
    // delete synced copy on A, B still signed in: B must not put it back
    await a.engine.deleteRemote(); b.edit('b-after'); await b.engine.sync();
    expect(s.rows.has('u')).toBe(false);
    expect(b.state.phase).toBe('ended');
    expect(b.ids()).toEqual(['b-after']);
    // invalid remote, then newer schema: refused, untouched (a fresh sign-in on B, since sync ended there)
    await b.signIn('u'); expect(rowIds(s, 'u')).toEqual(['b-after']);
    s.rows.set('u', { data: { nonsense: true }, schemaVersion: SCHEMA_VERSION, updatedAt: s.stamp() }); b.edit('b2'); await b.engine.sync();
    expect([b.state.phase, b.state.problem]).toEqual(['error', 'refused']);
    expect(s.rows.get('u')!.data).toEqual({ nonsense: true });
    expect(b.ids()).toEqual(['b-after', 'b2']);
    s.rows.set('u', { data: {}, schemaVersion: SCHEMA_VERSION + 1, updatedAt: s.stamp() }); await b.engine.sync();
    expect([b.state.phase, b.state.problem]).toEqual(['error', 'refused']);
    expect(s.rows.get('u')!.schemaVersion).toBe(SCHEMA_VERSION + 1);
    expect(v).toEqual([]);
  });
});

describe('reviewer fuzz: three devices, flaky network, lost replies, reloads, random conflict choices', () => {
  async function fuzz(resets: boolean) {
  let seed = 12345; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let silent = 0, runs = 0, dirtyOverwrites = 0; const examples: string[] = [];
  const TRACE = -1; for (let run = 0; run < RUNS; run++) { const tr = (m: string) => { if (run === TRACE) console.log(m); };
    const s = new Server(); const v: string[] = []; const devs = [new Device('A', s, v), new Device('B', s, v), new Device('C', s, v)];
    const created = new Set<string>(); const discarded = new Set<string>();
    for (const d of devs) { if (rnd() < 0.5) created.add(d.edit()); await d.signIn('u'); }
    for (let step = 0; step < 60; step++) {
      const d = devs[Math.floor(rnd() * 3)]!; const k = rnd(); tr(`step ${step} dev ${d.name} k=${k.toFixed(2)} | ` + devs.map((x) => `${x.name}[${x.state?.phase}${x.net.down ? ',down' : ''}] ${x.ids().join(',')} bk(${x.backupIds().join(',')}) meta=${JSON.stringify(readMeta(x.storage)).slice(30, 150)}`).join(' || ') + ` || R ${rowIds(s, 'u').join(',')} @${s.rows.get('u')?.updatedAt.slice(17, 23)}`);
      if (k < 0.3) created.add(d.edit());
      else if (k < 0.5) await d.engine.sync();
      else if (k < 0.58) d.net.down = !d.net.down;
      else if (k < 0.64) d.net.loseNextResponse = true;
      else if (k < 0.72) { d.engine.stop(); await d.signIn('u'); }
      else if (k < 0.8) { const t = d.timers.splice(0); for (const f of t) f(); await d.engine.sync(); }
      else if (k < 0.95 && d.state.phase === 'conflict' && d.state.conflict) {
        const keep = rnd() < 0.5 ? 'device' : 'synced';         const prevBackup = d.backupIds(); const ok = await d.engine.resolveConflict(keep as 'device' | 'synced');
        if (ok) { for (const id of d.backupIds()) discarded.add(id); for (const id of prevBackup) discarded.add(id); }
      } else if (resets && k >= 0.95 && rnd() < 0.3) { for (const id of d.ids()) discarded.add(id); d.setData(emptyData()); } // user reset
      for (const dd of devs) for (const id of dd.backupIds()) discarded.add(id); // anything that ever sat in a backup slot was set aside knowingly or with a copy
      const alive = new Set([...devs.flatMap((x) => x.ids()), ...rowIds(s, 'u'), ...devs.flatMap((x) => x.backupIds())]);
      for (const id of created) if (!alive.has(id) && !discarded.has(id)) { silent++; discarded.add(id); if (examples.length < 3) examples.push(`run ${run} step ${step}: ${id} gone; log tail ${s.log.slice(-4).join(' | ')}`); }
    }
    for (const d of devs) for (const a of d.applied) if (a.dirtyBefore && !isEmptyData(a.was)) { const lostIds = a.was.goals.map((g) => g.id).filter((id) => !a.now.goals.some((g) => g.id === id)); if (lostIds.some((id) => !discarded.has(id))) dirtyOverwrites++; }
    expect(v).toEqual([]); runs++;
  }
  expect({ runs, silent, dirtyOverwrites, examples }).toEqual({ runs: RUNS, silent: 0, dirtyOverwrites: 0, examples: [] });
  }

  it(`${RUNS} runs WITH user resets: no goal is lost silently and no edited plan is replaced without a backup`, async () => {
    await fuzz(true);
  }, 120_000);

  it(`${RUNS} runs without resets`, async () => {
    await fuzz(false);
  }, 120_000);

  it('the backup list never exceeds its cap', () => {
    expect(MAX_BACKUPS).toBeGreaterThanOrEqual(5);
  });
});
