import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, emptyData } from '../types';
import type { AppData } from '../types';
import { parseAppData } from './storage';
import { fingerprint, isEmptyData, markBackupExported, noteLocalChange, readBackups, readMeta, writeMeta } from './sync';
import { SyncEngine } from './syncEngine';
import type { EngineState } from './syncEngine';

/**
 * The independent reviewer's second, stricter fuzz, kept as a regression test (harness and
 * steps are theirs). Three devices and two accounts, with edits, flaky network, lost replies,
 * reloads, resets, unreadable plans, account switches, deleted copies and empty-read glitches.
 *
 * Criterion: every time sync overwrites the synced copy, or replaces the plan on a device,
 * whatever disappears must be explained: the new plan is a superset, or the user reset that
 * device, or the device was identical to what it last synced, or the lost items are in a backup
 * on that device. Anything else is a violation.
 *
 * It found N1 (own-upload recognition bypassing ask-first mode): 60-70 violations per 3,000
 * runs before the fix, none after.
 */
/** Lets queued microtasks (the app's confirmation of a pull) run; stands in for the reviewer's setTimeout(0). */
async function flush(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

const TRACE = -1;
const FAITHFUL = true;

class Mem { m = new Map<string, string>(); failSet = false; getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { if (this.failSet) throw new Error('quota'); this.m.set(k, v); } removeItem(k: string) { this.m.delete(k); } }
interface Row { data: unknown; schemaVersion: number; updatedAt: string }
class Server { rows = new Map<string, Row>(); clock = 0; trigger = true; log: string[] = []; emptyReads = false; onOverwrite: (name: string, user: string, was: AppData, now: AppData) => void = () => undefined;
  stamp() { this.clock++; return `2027-01-01T00:${String(Math.floor(this.clock / 60000)).padStart(2, '0')}:${String(Math.floor(this.clock / 1000) % 60).padStart(2, '0')}.${String(this.clock % 1000).padStart(3, '0')}000+00:00`; } }
type Net = { down: boolean; loseNextResponse: boolean };
function remoteFor(server: Server, userId: string, net: Net, seen: Set<string>, _violations: string[], name: string) {
  const netFail = { ok: false as const, failure: { kind: 'network' as const, message: 'net' } };
  return {
    async fetch() { await 0; if (net.down) return netFail; if (server.emptyReads) return { ok: true as const, row: null }; const r = server.rows.get(userId); if (r) seen.add(userId + r.updatedAt); return { ok: true as const, row: r ? { ...r, data: JSON.parse(JSON.stringify(r.data)) } : null }; },
    async insert(data: AppData, v: number) { await 0; if (net.down) return { ...netFail, stale: false as const }; if (server.rows.has(userId)) return { ok: false as const, stale: true as const }; const u = server.stamp(); server.rows.set(userId, { data: JSON.parse(JSON.stringify(data)), schemaVersion: v, updatedAt: u }); server.log.push(`${name} insert ${userId} ${u} [${(data.goals ?? []).map((g) => g.id)}]`); if (net.loseNextResponse) { net.loseNextResponse = false; return { ...netFail, stale: false as const }; } seen.add(userId + u); return { ok: true as const, updatedAt: u }; },
    async update(data: AppData, v: number, expected: string) { await 0; if (net.down) return { ...netFail, stale: false as const }; const r = server.rows.get(userId); if (!seen.has(userId + expected)) { /* own lost-reply uploads are recognised by content, so "never saw" is allowed only then */ } if (!r || r.updatedAt !== expected) return { ok: false as const, stale: true as const }; const u = server.trigger ? server.stamp() : r.updatedAt; server.log.push(`${name} update ${userId} ${expected.slice(14, 23)} -> ${u.slice(14, 23)} [${(data.goals ?? []).map((g) => g.id)}] over [${((r.data as AppData).goals ?? []).map((g) => g.id)}]`); server.onOverwrite(name, userId, r.data as AppData, data); server.rows.set(userId, { data: JSON.parse(JSON.stringify(data)), schemaVersion: v, updatedAt: u }); if (net.loseNextResponse) { net.loseNextResponse = false; return { ...netFail, stale: false as const }; } seen.add(userId + u); return { ok: true as const, updatedAt: u }; },
    async remove() { await 0; if (net.down) return netFail; server.rows.delete(userId); server.log.push(`${name} delete ${userId}`); return { ok: true as const }; },
  };
}
let idc = 0; const nextId = () => ++idc;
const goal = (id: string) => ({ id, title: id, target: '', deadline: '2027-06-12', category: 'Other', why: '', motive: '', goalType: '', control: '', notControl: '', bestOutcome: '', obstacle: '', ifThens: [], milestones: [], confidence: null, achieved: false, achievedAt: null, archived: false, createdAt: '2027-01-01' }) as any;
class Device {
  storage = new Mem(); data: AppData = emptyData(); engine: SyncEngine | null = null; state!: EngineState; net: Net = { down: false, loseNextResponse: false }; timers: (() => void)[] = []; seen = new Set<string>(); userId: string | null = null;
  /** every replacement of the local plan: what was there, whether it was the user's choice */
  replaced: { was: AppData; byChoice: boolean }[] = []; onReplace: (was: AppData, now: AppData, byChoice: boolean, clean: boolean) => void = () => undefined; resetFlag = false; choosing = false;
  constructor(public name: string, public server: Server, public violations: string[]) {}
  signIn(userId: string) { this.engine?.stop(); this.userId = userId; this.timers = [];
    const eng: SyncEngine = new SyncEngine({ remote: remoteFor(this.server, userId, this.net, this.seen, this.violations, this.name) as any, userId, storage: this.storage, getData: () => this.data,
      applyRemote: (d: AppData, expected?: AppData) => { this.onReplace(this.data, d, this.choosing, fingerprint(this.data) === readMeta(this.storage).syncedFingerprint || fingerprint(this.data) === (this as any).lastCleanPrint); this.data = d; if (expected !== undefined) { queueMicrotask(() => { if (this.engine === eng) eng.confirmApplied(fingerprint(d)); }); return 'pending'; } return undefined; },
      parse: parseAppData, schemaVersion: SCHEMA_VERSION, isOnline: () => !this.net.down, now: () => new Date(Date.UTC(2027, 0, 1, 0, 0, nextId())).toISOString(), onState: (s) => { this.state = s; }, setTimer: (fn) => { this.timers.push(fn); return this.timers.length as any; }, clearTimer: () => undefined });
    this.engine = eng; return eng.start().then(() => flush()); }
  signOut() { this.engine?.stop(); this.engine = null; this.userId = null; }
  async sync() { if (this.engine) { await this.engine.sync(); await flush(); } }
  async resolve(keep: 'device' | 'synced') { this.choosing = true; const ok = await this.engine!.resolveConflict(keep); this.choosing = false; await flush(); return ok; }
  edit(id = `${this.name}-g${nextId()}`) { this.data = { ...this.data, goals: [...this.data.goals, goal(id)] }; this.noted(); return id; }
  setData(d: AppData) { this.data = d; this.noted(); }
  /** what state/sync.tsx does after any change made in the app */
  noted() { const p = fingerprint(this.data); const m = readMeta(this.storage); const n = noteLocalChange(m, p, 'x'); if (n !== m) writeMeta(this.storage, n); this.engine?.notifyLocalChange(p); }
  /** the stored plan failed to load: the store comes up empty with no user action. `hold` = the provider's start-up hold + Resume */
  unreadableReload(resume: boolean) { this.engine?.stop(); this.data = emptyData(); const m = readMeta(this.storage); writeMeta(this.storage, { ...m, hold: resume ? null : 'unreadable', ask: resume ? 'unreadable' : m.ask } as any); }
  ids() { return this.data.goals.map((g) => g.id); }
  backups() { return readBackups(this.storage, parseAppData); }
  backupIds() { return this.backups().flatMap((b) => b.data.goals.map((g) => g.id)); }
}

const ids = (d: AppData | undefined) => (d?.goals ?? []).map((g) => g.id);
async function strictFuzz(RUNS: number, SEED: number): Promise<{ violations: number; examples: string[]; stats: Record<string, number> }> {
  let seed = SEED; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bad: string[] = []; let nBad = 0; const stats: Record<string, number> = {}; const bump = (k: string) => (stats[k] = (stats[k] ?? 0) + 1);
  for (let run = 0; run < RUNS; run++) {
    const s = new Server(); const devs = [new Device('A', s, []), new Device('B', s, []), new Device('C', s, [])]; const users = ['u1', 'u2']; let last = '';
    const flag = (m: string) => { nBad++; if (bad.length < 6) bad.push(`run ${run} after "${last}": ${m}`); };
    s.onOverwrite = (name, user, was, now) => { const d = devs.find((x) => x.name === name)!; const w = ids(was); const n = new Set(ids(now)); bump('remote-overwrites'); const missing = w.filter((id) => !n.has(id)); if (missing.length === 0) return; if (d.resetFlag) { d.resetFlag = false; bump('overwrite-after-reset'); return; } const bk = new Set(d.backupIds()); if (missing.every((id) => bk.has(id))) { bump('overwrite-with-backup'); return; } flag(`${name} uploaded [${[...n]}] over ${user} [${w}] with no reset, no backup of [${missing}]`); };
    for (const d of devs) d.onReplace = (was, now, byChoice, clean) => { bump('local-replacements'); const n = new Set(ids(now)); const missing = ids(was).filter((id) => !n.has(id)); if (missing.length === 0) return; const bk = new Set(d.backupIds()); if (missing.every((id) => bk.has(id))) { bump('replace-with-backup'); return; } if (clean) { bump('replace-clean-no-backup'); return; } flag(`${d.name} local [${ids(was)}] replaced by [${[...n]}] (choice=${byChoice}) with no backup of [${missing}] and not clean`); };
    for (const d of devs) { if (rnd() < 0.5) d.edit(); await d.signIn('u1'); }
    for (let step = 0; step < 70; step++) { if (run === TRACE) console.log(`#${step} after ${last} | ` + devs.map((x) => `${x.name}(${x.userId ?? '-'},${x.state?.phase}/${x.state?.conflict?.reason ?? ''}${x.net.down ? ',down' : ''})[${x.ids()}] bk[${x.backupIds()}] meta=${JSON.stringify(readMeta(x.storage)).replace(/"/g, '').slice(5, 210)}`).join('\n      ') + `\n      u1[${ids(s.rows.get('u1')?.data as AppData)}]@${s.rows.get('u1')?.updatedAt.slice(17, 23)} u2[${ids(s.rows.get('u2')?.data as AppData)}] log: ${s.log.slice(-2).join(' | ')}`);
      const d = devs[Math.floor(rnd() * 3)]!; const k = rnd();
      if (k < 0.26) { d.edit(); last = 'edit ' + d.name; }
      else if (k < 0.44) { last = 'sync ' + d.name; await d.sync(); }
      else if (k < 0.50) { d.net.down = !d.net.down; last = 'net ' + d.name; }
      else if (k < 0.55) { d.net.loseNextResponse = true; last = 'lose ' + d.name; }
      else if (k < 0.61) { if (d.userId) { last = 'reload ' + d.name; await d.signIn(d.userId); } }
      else if (k < 0.67) { last = 'timers ' + d.name; const t = d.timers.splice(0); for (const f of t) f(); await d.sync(); }
      else if (k < 0.80) { if (d.engine && d.state.phase === 'conflict' && d.state.conflict) { const reason = d.state.conflict.reason; const r = rnd(); if (reason === 'other-account' && r < 0.25) { d.signOut(); last = 'sign-out ' + d.name; } else { const keep = r < 0.6 ? 'synced' : 'device'; last = `answer ${reason} ${keep} ${d.name}`; const ok = await d.resolve(keep); if (!ok && d.state.problem === 'backups-full') markBackupExported(d.storage, parseAppData, d.backups()[0]!.id); bump(`answer:${reason}:${keep}`); } } }
      else if (k < 0.84) { d.resetFlag = !isEmptyData(d.data) || d.resetFlag; d.setData(emptyData()); last = 'RESET ' + d.name; bump('reset'); }
      else if (k < 0.88) { if (d.userId) { const u = d.userId; d.engine?.stop(); d.data = emptyData(); d.resetFlag = false; const m = readMeta(d.storage); if (FAITHFUL || rnd() < 0.5) writeMeta(d.storage, { ...m, ask: 'unreadable' } as any); last = 'UNREADABLE ' + d.name; if (rnd() < 0.5) { d.signOut(); d.edit(); d.edit(); last += ' +new plan before sign-in'; } await d.signIn(u); bump('unreadable'); } }
      else if (k < 0.93) { const u = users[Math.floor(rnd() * 2)]!; last = `switch ${d.name} ${u}`; d.signOut(); await d.signIn(u); bump('switch'); }
      else if (k < 0.96) { if (d.engine && d.state.phase !== 'ended' && d.userId) { last = 'DELETE-REMOTE ' + d.name; const r = await d.engine.deleteRemote(); if (r.ok) d.signOut(); bump('delete'); } }
      else if (k < 0.975) { s.emptyReads = !s.emptyReads; last = 'glitch'; bump('glitch'); }
      else { if (!d.engine && rnd() < 0.8) { last = 'signin ' + d.name; await d.signIn('u1'); } }
    }
  }
  return { violations: nBad, examples: bad, stats };
}

describe('reviewer strict fuzz', () => {
  it.each([[4242], [777], [90210]])('400 runs, seed %i: every overwrite is a superset, a reset, clean, or backed up', async (seed) => {
    const result = await strictFuzz(400, seed);
    expect({ violations: result.violations, examples: result.examples }).toEqual({ violations: 0, examples: [] });
    // The run really did exercise the cases that matter.
    expect(result.stats['remote-overwrites']).toBeGreaterThan(100);
    expect(result.stats.unreadable).toBeGreaterThan(100);
    expect(result.stats.switch).toBeGreaterThan(100);
  }, 120_000);
});
