import type { AppData } from '../types';
import { emptyData } from '../types';
import type { ParseResult, StorageLike } from './storage';
import {
  MAX_BACKUPS, PUSH_DEBOUNCE_MS, RETRY_MS, addBackup, belongsToAnotherAccount, countsOf, decideSync, emptyMeta, fingerprint,
  isEmptyData, localState, metaForUser, noteLocalChange, noteSending, noteSynced, readMeta, sharesNothing, writeMeta,
} from './sync';
import type { ConflictReason, Counts, FailureKind, NewBackup, RemoteFacts, SyncFailure, SyncMeta } from './sync';
import type { RemoteRow, RemoteStore, Removed } from './syncRemote';

/** 'ended': sync has stopped for good on this device (the synced copy was deleted); the plan here is untouched. */
export type EnginePhase = 'idle' | 'syncing' | 'offline' | 'error' | 'conflict' | 'ended';

export interface ConflictSide {
  /** When this copy was last changed (ISO time), if known. Device times and upload times come from different clocks. */
  changedAt: string | null;
  counts: Counts;
}

export interface ConflictInfo {
  reason: ConflictReason;
  device: ConflictSide;
  /** null when the account has no synced copy (only possible for 'other-account'). */
  synced: ConflictSide | null;
}

export interface EngineState {
  phase: EnginePhase;
  /** Changes on this device are waiting to be uploaded. */
  pending: boolean;
  /** What went wrong, in words, when the phase is offline, error, ended or (after a failed choice) conflict. */
  message: string | null;
  /**
   * 'refused': the synced copy cannot be used (too new, or unreadable). 'backups-full': a backup
   * had to be saved first and the list is full. 'deleted': the synced copy was deleted.
   */
  problem: FailureKind | 'refused' | 'backups-full' | 'deleted' | null;
  conflict: ConflictInfo | null;
  /** When this device last confirmed it matches the synced copy (ISO time, this device's clock). */
  lastCheckedAt: string | null;
}

export type Timer = ReturnType<typeof setTimeout>;

export interface EngineDeps {
  remote: RemoteStore;
  userId: string;
  /** Where the bookkeeping and the backups live; null when the browser blocks storage. */
  storage: StorageLike | null;
  /** The plan as it is on this device right now. */
  getData(): AppData;
  /**
   * Replace the plan on this device. `expected` is the plan the engine based its decision on
   * (absent when the user chose in a dialog). Return 'pending' if the replacement is only
   * requested (it may yet be refused because the plan changed in the meantime): the engine
   * then records nothing until `confirmApplied` is called. Otherwise getData() must give
   * `data` as soon as this returns.
   */
  applyRemote(data: AppData, expected?: AppData): void | 'pending';
  /** The app's own import validation and migration. */
  parse(raw: unknown): ParseResult;
  /** The newest schema this app can read and the one it writes. */
  schemaVersion: number;
  isOnline(): boolean;
  /** Current time as an ISO string. */
  now(): string;
  onState(state: EngineState): void;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (timer: Timer) => void;
  /**
   * Is the sign-in still good? Asked before concluding that the synced copy was deleted, because
   * a rejected session also reads as "no row". 'unknown' when the answer could not be had (offline).
   */
  checkSession?: () => Promise<'ok' | 'invalid' | 'unknown'>;
  /** Pause before the second look for a copy that seems to be gone. Resolves at once when not given. */
  wait?: (ms: number) => Promise<void>;
}

/** How long to wait before looking a second time for a synced copy that seems to have been deleted. */
export const CONFIRM_DELETED_MS = 2000;
/** How many uploads in a row may come back without `updated_at` moving before sync stops trying by itself. */
export const MAX_UNSTAMPED_WRITES = 3;

const MAX_PASSES = 4;
const MAX_RETRY_MS = 5 * 60_000;

/**
 * Keeps one device and the account's synced copy in step. The plan in
 * localStorage stays the source of truth for the app; this only decides when to
 * upload it, when to replace it, and when to stop and ask.
 *
 * It never overwrites either side without the rule in `decideSync` allowing it,
 * a copy that is about to be replaced by anything other than a newer version of
 * itself is added to the backups first, and every failure leaves the plan on
 * this device exactly as it was.
 */
export class SyncEngine {
  private readonly deps: EngineDeps;
  private stopped = false;
  private running: Promise<void> | null = null;
  private again = false;
  private debounce: Timer | null = null;
  private retry: Timer | null = null;
  private retryDelay = RETRY_MS;
  private memoryMeta: SyncMeta = emptyMeta();
  private storageWorks = true;
  /** The plan here was last synced by another account: nothing moves until the user says which way. */
  private otherAccount = false;
  private held: { info: ConflictInfo; row: RemoteRow | null; data: AppData | null } | null = null;
  /** A replacement of the local plan that the app has been asked to make but has not confirmed. */
  private awaiting: { print: string; updatedAt: string } | null = null;
  /** Uploads in a row that the service accepted without moving `updated_at` (see recordWrite). */
  private unstamped = 0;
  /** The next cycle was asked for by the retry timer or by the user, not by an edit or a wake-up. */
  private deliberate = false;
  private state: EngineState = { phase: 'idle', pending: false, message: null, problem: null, conflict: null, lastCheckedAt: null };

  constructor(deps: EngineDeps) {
    this.deps = deps;
  }

  /** Claims the bookkeeping for this account (unless it belongs to another one) and runs the first sync. */
  start(): Promise<void> {
    const stored = readMeta(this.deps.storage);
    if (belongsToAnotherAccount(stored, this.deps.userId) && !isEmptyData(this.deps.getData())) {
      // Kept in memory only: the other account's bookkeeping stays on disk until the user has chosen.
      this.otherAccount = true;
      this.memoryMeta = metaForUser(stored, this.deps.userId);
    } else {
      this.memoryMeta = stored;
      const meta = metaForUser(stored, this.deps.userId);
      if (meta !== stored) this.saveMeta(meta);
    }
    return this.sync();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
  }

  getState(): EngineState {
    return this.state;
  }

  /**
   * The plan changed on this device through something done in the app: upload it after a short
   * pause, so a burst of edits is one upload. `print` is the fingerprint of the plan as it now is.
   */
  notifyLocalChange(print?: string): void {
    if (this.stopped) return;
    if (print !== undefined) {
      if (this.awaiting && this.awaiting.print !== print) this.awaiting = null; // the plan moved on: that replacement did not happen
      // When the bookkeeping cannot be read back from storage, the engine's own copy has to carry the flag.
      if (this.usingMemory()) this.memoryMeta = noteLocalChange(this.memoryMeta, print, this.deps.now());
    }
    if (this.held) return;
    this.emit({ pending: true });
    if (this.debounce !== null) this.clear(this.debounce);
    this.debounce = this.timer(() => {
      this.debounce = null;
      void this.sync();
    }, PUSH_DEBOUNCE_MS);
  }

  /**
   * The app reports that the plan on this device now has fingerprint `print`. Returns true when
   * that is the replacement the engine asked for, which is only then recorded as synced.
   */
  confirmApplied(print: string): boolean {
    const awaiting = this.awaiting;
    if (!awaiting || awaiting.print !== print || this.stopped) return false;
    this.awaiting = null;
    this.saveMeta(noteSynced(this.loadMeta(), print, awaiting.updatedAt));
    this.succeed();
    return true;
  }

  /** The user pressed "Sync now": also tries again after sync stopped trying by itself. */
  syncNow(): Promise<void> {
    this.unstamped = 0;
    this.deliberate = true;
    return this.sync();
  }

  /** Sync now. Calls made while a sync is running are folded into one follow-up run. */
  sync(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.debounce !== null) {
      this.clear(this.debounce);
      this.debounce = null;
    }
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.cycle();
        } while (this.again && !this.stopped);
      } catch {
        this.fail({ kind: 'other', message: 'Sync stopped unexpectedly. Your plan on this device was not changed.' });
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /**
   * Settles a held conflict. The copy that loses is added to the backups first;
   * if that cannot be saved, nothing is changed. Returns false when the choice
   * could not be carried out.
   */
  async resolveConflict(keep: 'device' | 'synced'): Promise<boolean> {
    if (!this.held || this.stopped) return false;
    if (this.running) await this.running;
    const held = this.held;
    if (!held || this.stopped) return false;
    const d = this.deps;
    const local = d.getData();
    const localPrint = fingerprint(local);
    const meta = this.loadMeta();
    const savedAt = d.now();
    const reason = held.info.reason === 'other-account' ? 'account' : 'conflict';

    if (keep === 'synced') {
      if (!isEmptyData(local) && !this.backup({ savedAt, source: 'device', reason, changedAt: meta.localChangedAt, data: local }, 'conflict')) return false;
      const next = held.data ?? emptyData();
      d.applyRemote(next);
      if (held.row) this.saveMeta(noteSynced({ ...meta, dirty: false, dirtyFingerprint: null }, fingerprint(next), held.row.updatedAt));
      else this.saveMeta({ ...meta, dirty: false, dirtyFingerprint: null, sentFingerprints: [], ask: null });
    } else {
      if (held.row && held.data && !isEmptyData(held.data)) {
        if (!this.backup({ savedAt, source: 'synced', reason, changedAt: held.row.updatedAt, data: held.data }, 'conflict')) return false;
      }
      // Record that this exact synced version has been seen and overruled. The upload that follows
      // only replaces that version: if it changed again meanwhile, the question is asked again.
      const base = { ...meta, dirty: true, dirtyFingerprint: localPrint, sentFingerprints: [], ask: null };
      this.saveMeta(held.row && held.data ? { ...base, lastSyncedRemoteUpdatedAt: held.row.updatedAt, syncedFingerprint: fingerprint(held.data) } : base);
    }
    this.otherAccount = false;
    this.held = null;
    this.emit({ conflict: null, message: null, problem: null, phase: 'syncing' });
    await this.sync();
    return true;
  }

  /**
   * Deletes the account's synced copy (never anything on this device) and ends
   * syncing here; the caller signs out. If the delete fails, syncing carries on.
   * Other devices that synced before see that the copy is gone and stop too.
   */
  async deleteRemote(): Promise<Removed> {
    if (this.stopped) return { ok: false, failure: { kind: 'other', message: 'Sync is not running.' } };
    this.stopped = true;
    this.clearTimers();
    if (this.running) await this.running;
    const removed = await this.deps.remote.remove();
    if (!removed.ok) {
      this.stopped = false;
      this.fail(removed.failure);
      return removed;
    }
    this.end('The synced copy was deleted and sync is off on this device. Your plan is still on this device.');
    return removed;
  }

  // ------------------------------------------------------------------ internals

  private async cycle(): Promise<void> {
    const d = this.deps;
    if (this.held) {
      this.emit({ phase: 'conflict' });
      return;
    }
    const deliberate = this.deliberate;
    this.deliberate = false;
    // While the service is not stamping uploads, an edit or a wake-up does not trigger yet another
    // write: only the (limited, backed-off) retries and the user's own "Sync now" do.
    if (this.unstamped > 0 && !deliberate) return;
    if (!d.isOnline()) {
      this.fail({ kind: 'network', message: 'This device is offline.' });
      return;
    }
    this.emit({ phase: 'syncing', message: null, problem: null });
    this.awaiting = null;

    let staleWrites = 0;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      if (this.stopped) return;

      // Usual case first: the user changed the plan here and this device has synced before. One
      // conditional write, which only succeeds if the synced copy is still the version last seen.
      const before = this.loadMeta();
      const sending = d.getData();
      const sendingPrint = fingerprint(sending);
      const mustAsk = this.otherAccount || before.ask !== null;
      const expected = before.lastSyncedRemoteUpdatedAt;
      if (pass === 0 && !mustAsk && expected !== null && localState(before, sendingPrint, isEmptyData(sending)) === 'edited') {
        this.saveMeta(noteSending(before, sendingPrint));
        const written = await d.remote.update(sending, d.schemaVersion, expected);
        if (this.stopped) return;
        if (written.ok) {
          if (!this.recordWrite(sendingPrint, written.updatedAt, expected)) return;
          if (fingerprint(d.getData()) !== sendingPrint) continue; // edited while uploading: go round again
          this.succeed();
          return;
        }
        if (!written.stale) {
          this.fail(written.failure);
          return;
        }
        staleWrites++;
      }

      // Otherwise look at the synced copy and apply the rule.
      const fetched = await d.remote.fetch();
      if (this.stopped) return;
      if (!fetched.ok) {
        this.fail(fetched.failure);
        return;
      }
      const row = fetched.row;
      let meta = this.loadMeta();
      const local = d.getData();
      const localPrint = fingerprint(local);
      const localEmpty = isEmptyData(local);

      let remoteData: AppData | null = null;
      let remoteError = '';
      let facts: RemoteFacts | null = null;
      if (row) {
        if (row.schemaVersion <= d.schemaVersion) {
          const parsed = d.parse(row.data);
          if (parsed.ok) remoteData = parsed.data;
          else remoteError = parsed.error;
        }
        const remotePrint = remoteData !== null ? fingerprint(remoteData) : null;
        // Not while the device is in ask-first mode (its plan was lost and remade): there, this very copy
        // may be the only one left of the lost plan, and nothing may replace it without a question.
        if (remotePrint !== null && meta.ask === null && meta.sentFingerprints.includes(remotePrint) && !this.otherAccount && row.updatedAt !== meta.lastSyncedRemoteUpdatedAt) {
          // The synced copy is one of this device's own uploads, whose reply never arrived. It is the
          // new baseline, not somebody else's change.
          meta = noteSynced(meta, remotePrint, row.updatedAt);
          this.saveMeta(meta);
        }
        facts = {
          updatedAt: row.updatedAt,
          schemaVersion: row.schemaVersion,
          valid: remoteData !== null,
          empty: remoteData !== null && isEmptyData(remoteData),
          sameAsLocal: remotePrint === localPrint,
        };
      }

      // A plan that another account synced from this device is never moved either way without asking.
      if (this.otherAccount && !localEmpty && !(facts && (facts.schemaVersion > d.schemaVersion || !facts.valid || facts.sameAsLocal))) {
        this.hold({
          reason: 'other-account',
          device: { changedAt: meta.localChangedAt, counts: countsOf(local) },
          synced: row && remoteData ? { changedAt: row.updatedAt, counts: countsOf(remoteData) } : null,
        }, row, remoteData);
        return;
      }

      if (this.otherAccount && localEmpty) {
        // The other account's plan is no longer on this device, so there is nothing left to ask about.
        this.otherAccount = false;
        this.saveMeta(meta);
      }

      const state = meta.ask !== null ? 'unexplained' : localState(meta, localPrint, localEmpty);
      const decision = decideSync({ empty: localEmpty, state, lastSynced: meta.lastSyncedRemoteUpdatedAt }, facts, d.schemaVersion);

      switch (decision.action) {
        case 'none':
          this.succeed();
          return;

        case 'adopt':
          if (row) this.saveMeta(noteSynced(meta, localPrint, row.updatedAt));
          this.otherAccount = false;
          this.succeed();
          return;

        case 'push': {
          this.saveMeta(noteSending(meta, localPrint));
          const written = row
            ? await d.remote.update(local, d.schemaVersion, row.updatedAt)
            : await d.remote.insert(local, d.schemaVersion);
          if (this.stopped) return;
          if (written.ok) {
            if (!this.recordWrite(localPrint, written.updatedAt, row ? row.updatedAt : null)) return;
            if (fingerprint(d.getData()) !== localPrint) continue;
            this.succeed();
            return;
          }
          if (!written.stale) {
            this.fail(written.failure);
            return;
          }
          // The synced copy moved between reading and writing. Look again, once; a second miss
          // means the service is quietly refusing the write, which must not become a loop.
          staleWrites++;
          if (staleWrites >= 2) {
            this.fail({ kind: 'other', message: 'The sync service did not accept the upload. Your plan is still saved on this device.' });
            return;
          }
          continue;
        }

        case 'pull': {
          if (!row || !remoteData) throw new Error('sync rule chose the synced copy without one');
          if (!localEmpty && (isEmptyData(remoteData) || sharesNothing(local, remoteData))) {
            // An emptied synced copy is about to clear this device, or one with none of the same goals
            // and races is about to replace its plan (a different plan, not a newer version): keep what was here.
            const reason = isEmptyData(remoteData) ? 'emptied' : 'unrelated';
            const kept = this.backup({ savedAt: d.now(), source: 'device', reason, changedAt: meta.localChangedAt, data: local }, 'error');
            if (!kept) return;
          }
          const remotePrint = fingerprint(remoteData);
          if (d.applyRemote(remoteData, local) === 'pending') {
            // Recorded as synced only when the app confirms the plan really was replaced.
            this.awaiting = { print: remotePrint, updatedAt: row.updatedAt };
            return;
          }
          this.saveMeta(noteSynced(meta, remotePrint, row.updatedAt));
          this.succeed();
          return;
        }

        case 'conflict': {
          if (!row || !remoteData) throw new Error('sync rule raised a conflict without a synced copy');
          this.hold({
            reason: meta.ask === 'unreadable' ? 'local-unreadable' : decision.reason,
            device: { changedAt: meta.localChangedAt, counts: countsOf(local) },
            synced: { changedAt: row.updatedAt, counts: countsOf(remoteData) },
          }, row, remoteData);
          return;
        }

        case 'refuse': {
          const message =
            decision.reason === 'schema-too-new'
              ? `The synced copy was saved by a newer version of this app (schema ${row?.schemaVersion ?? '?'}; this version reads up to ${d.schemaVersion}). Nothing was changed on this device or in the synced copy. To update this device, press Reload on the “new version” notice when it appears, or close the app completely and open it again; then sync.`
              : `The synced copy could not be read (${remoteError.replace(/\.$/, '')}). Nothing was changed on this device, and the synced copy was left as it is.`;
          this.clearTimers();
          this.emit({ phase: 'error', message, problem: 'refused' });
          return;
        }

        case 'deleted': {
          // One empty answer is not proof: a rejected session reads the same. Check the sign-in,
          // then look once more after a pause, and only then conclude that the copy was deleted.
          const session = d.checkSession ? await d.checkSession() : 'ok';
          if (this.stopped) return;
          if (session === 'invalid') {
            this.fail({ kind: 'auth', message: 'Your sign-in could not be confirmed, so the synced copy cannot be read. Sign out and sign in again. Your plan is still on this device.' });
            return;
          }
          if (session === 'unknown') {
            this.fail({ kind: 'network', message: 'The sync service could not be reached.' });
            return;
          }
          if (d.wait) await d.wait(CONFIRM_DELETED_MS);
          if (this.stopped) return;
          const again = await d.remote.fetch();
          if (this.stopped) return;
          if (!again.ok) {
            this.fail(again.failure);
            return;
          }
          if (again.row !== null) continue; // it is there after all: apply the rule to what was read
          this.end('The synced copy was deleted from another device, so sync has been turned off here. Your plan is still on this device.');
          return;
        }
      }
    }
    // The plan kept changing while uploading; pick it up after the usual pause.
    this.notifyLocalChange();
  }

  /** Records a completed write, unless the service shows it is not stamping changes (see below). */
  private recordWrite(print: string, updatedAt: string, expected: string | null): boolean {
    if (expected !== null && updatedAt === expected) {
      // Every write must move `updated_at`: the conditional write depends on it to notice other
      // devices. If it did not move, the copies cannot be trusted to be in step.
      this.unstamped++;
      const message = 'The sync service is not recording when the synced copy changes, so changes from another device could be missed. Sync is not reliable until that is fixed. Your plan is still saved on this device.';
      if (this.unstamped >= MAX_UNSTAMPED_WRITES) {
        // Enough: no more uploads until the user asks.
        this.clearTimers();
        this.emit({ phase: 'error', problem: 'other', message: `${message} Sync has stopped trying; press “Sync now” to try again.` });
      } else {
        this.fail({ kind: 'other', message });
      }
      return false;
    }
    this.unstamped = 0;
    this.saveMeta(noteSynced(this.loadMeta(), print, updatedAt));
    return true;
  }

  private hold(info: ConflictInfo, row: RemoteRow | null, data: AppData | null): void {
    this.held = { info, row, data };
    this.clearTimers();
    this.emit({ phase: 'conflict', conflict: info, message: null, problem: null, pending: false });
  }

  /** Sync is over on this device: back to "never synced", nothing local touched. */
  private end(message: string): void {
    const meta = this.loadMeta();
    if (!this.otherAccount) {
      this.saveMeta({ ...meta, lastSyncedRemoteUpdatedAt: null, syncedFingerprint: null, sentFingerprints: [], dirty: false, dirtyFingerprint: null, ask: null });
    }
    this.held = null;
    this.awaiting = null;
    this.stopped = true;
    this.clearTimers();
    this.emit({ phase: 'ended', pending: false, conflict: null, message, problem: 'deleted' });
  }

  /**
   * Adds a copy to the backups. On failure nothing has been changed anywhere; the reason is
   * shown and the caller must stop. `during` says which state to stay in.
   */
  private backup(entry: NewBackup, during: 'conflict' | 'error'): boolean {
    const added = addBackup(this.deps.storage, this.deps.parse, entry);
    if (added.ok) return true;
    const message =
      added.reason === 'full'
        ? `Sync has to set a copy of your plan aside first, and there are already ${MAX_BACKUPS} backups on this device that have not been exported. Nothing was changed. Open Settings, export or delete a backup under “Sync across devices”, then try again.`
        : 'A backup of the copy that would be replaced could not be saved on this device, so nothing was changed. Free up some browser storage, or export a backup first, then try again.';
    this.clearTimers();
    this.emit({ phase: during, problem: added.reason === 'full' ? 'backups-full' : 'other', message });
    return false;
  }

  private succeed(): void {
    if (this.retry !== null) {
      this.clear(this.retry);
      this.retry = null;
    }
    this.retryDelay = RETRY_MS;
    this.emit({ phase: 'idle', pending: false, message: null, problem: null, lastCheckedAt: this.deps.now() });
  }

  /** Records a failure and tries again later. The plan on this device is never touched here. */
  private fail(failure: SyncFailure): void {
    this.emit({ phase: failure.kind === 'network' ? 'offline' : 'error', message: failure.message, problem: failure.kind });
    if (this.stopped) return;
    if (this.retry !== null) this.clear(this.retry);
    const delay = this.retryDelay;
    this.retryDelay = Math.min(this.retryDelay * 2, MAX_RETRY_MS);
    this.retry = this.timer(() => {
      this.retry = null;
      this.deliberate = true;
      void this.sync();
    }, delay);
  }

  private emit(patch: Partial<EngineState>): void {
    this.state = { ...this.state, ...patch };
    this.deps.onState(this.state);
  }

  private usingMemory(): boolean {
    if (!this.storageWorks || !this.deps.storage) return true;
    return readMeta(this.deps.storage).userId !== this.deps.userId;
  }

  /** Read from storage each time (another tab may have synced); fall back to memory when storage is blocked or belongs to another account. */
  private loadMeta(): SyncMeta {
    if (!this.storageWorks || !this.deps.storage) return this.memoryMeta;
    const meta = readMeta(this.deps.storage);
    return meta.userId === this.deps.userId ? meta : this.memoryMeta;
  }

  private saveMeta(meta: SyncMeta): void {
    this.memoryMeta = meta;
    this.storageWorks = writeMeta(this.deps.storage, meta);
  }

  private timer(fn: () => void, ms: number): Timer {
    return (this.deps.setTimer ?? setTimeout)(fn, ms);
  }

  private clear(timer: Timer): void {
    (this.deps.clearTimer ?? clearTimeout)(timer);
  }

  private clearTimers(): void {
    if (this.debounce !== null) this.clear(this.debounce);
    if (this.retry !== null) this.clear(this.retry);
    this.debounce = null;
    this.retry = null;
  }
}
