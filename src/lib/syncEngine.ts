import type { AppData } from '../types';
import type { ParseResult, StorageLike } from './storage';
import {
  PUSH_DEBOUNCE_MS, RETRY_MS, countsOf, decideSync, emptyMeta, fingerprint, isDirty, isEmptyData, metaForUser,
  noteSynced, readMeta, writeBackup, writeMeta,
} from './sync';
import type { Counts, FailureKind, RemoteFacts, SyncFailure, SyncMeta } from './sync';
import type { RemoteRow, RemoteStore, Removed } from './syncRemote';

export type EnginePhase = 'idle' | 'syncing' | 'offline' | 'error' | 'conflict';

export interface ConflictSide {
  /** When this copy was last changed (ISO time), if known. */
  changedAt: string | null;
  counts: Counts;
}

export interface ConflictInfo {
  reason: 'first-sync' | 'both-changed';
  device: ConflictSide;
  synced: ConflictSide;
}

export interface EngineState {
  phase: EnginePhase;
  /** Changes on this device are waiting to be uploaded. */
  pending: boolean;
  /** What went wrong, in words, when the phase is offline, error or (after a failed choice) conflict. */
  message: string | null;
  /** 'refused' when the synced copy cannot be used (too new, or unreadable). */
  problem: FailureKind | 'refused' | null;
  conflict: ConflictInfo | null;
  /** When this device last confirmed it matches the synced copy (ISO time, this device's clock). */
  lastCheckedAt: string | null;
}

export type Timer = ReturnType<typeof setTimeout>;

export interface EngineDeps {
  remote: RemoteStore;
  userId: string;
  /** Where the bookkeeping and the backup slot live; null when the browser blocks storage. */
  storage: StorageLike | null;
  /** The plan as it is on this device right now. */
  getData(): AppData;
  /** Replace the plan on this device (save it, then show it). After it returns, getData() must give `data`. */
  applyRemote(data: AppData): void;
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
}

const MAX_PASSES = 4;
const MAX_RETRY_MS = 5 * 60_000;

/**
 * Keeps one device and the account's synced copy in step. The plan in
 * localStorage stays the source of truth for the app; this only decides when to
 * upload it, when to replace it, and when to stop and ask.
 *
 * It never overwrites either side without the rule in `decideSync` allowing it,
 * and every failure leaves the plan on this device exactly as it was.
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
  private held: { info: ConflictInfo; row: RemoteRow; data: AppData } | null = null;
  private state: EngineState = { phase: 'idle', pending: false, message: null, problem: null, conflict: null, lastCheckedAt: null };

  constructor(deps: EngineDeps) {
    this.deps = deps;
  }

  /** Claims the bookkeeping for this account and runs the first sync. */
  start(): Promise<void> {
    this.memoryMeta = readMeta(this.deps.storage);
    const meta = metaForUser(this.memoryMeta, this.deps.userId);
    if (meta !== this.memoryMeta) this.saveMeta(meta);
    return this.sync();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
  }

  getState(): EngineState {
    return this.state;
  }

  /** The plan changed on this device: upload it after a short pause, so a burst of edits is one upload. */
  notifyLocalChange(): void {
    if (this.stopped) return;
    if (this.held) return;
    this.emit({ pending: true });
    if (this.debounce !== null) this.clear(this.debounce);
    this.debounce = this.timer(() => {
      this.debounce = null;
      void this.sync();
    }, PUSH_DEBOUNCE_MS);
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
   * Settles a held conflict. The copy that loses is written to the backup slot
   * first; if that cannot be saved, nothing is changed. Returns false when the
   * choice could not be carried out.
   */
  async resolveConflict(keep: 'device' | 'synced'): Promise<boolean> {
    const held = this.held;
    if (!held || this.stopped) return false;
    if (this.running) await this.running;
    const d = this.deps;
    const local = d.getData();
    const meta = this.loadMeta();
    const savedAt = d.now();

    if (keep === 'synced') {
      if (!isEmptyData(local)) {
        const kept = writeBackup(d.storage, { v: 1, savedAt, source: 'device', reason: 'conflict', changedAt: meta.localChangedAt, data: local });
        if (!kept) return this.backupFailed();
      }
      d.applyRemote(held.data);
      this.saveMeta(noteSynced(meta, fingerprint(held.data), held.row.updatedAt));
    } else {
      if (!isEmptyData(held.data)) {
        const kept = writeBackup(d.storage, { v: 1, savedAt, source: 'synced', reason: 'conflict', changedAt: held.row.updatedAt, data: held.data });
        if (!kept) return this.backupFailed();
      }
      // Record that this exact synced version has been seen and overruled. The upload that follows
      // only replaces that version: if it changed again meanwhile, the question is asked again.
      this.saveMeta({ ...meta, lastSyncedRemoteUpdatedAt: held.row.updatedAt, syncedFingerprint: fingerprint(held.data), dirty: true });
    }
    this.held = null;
    this.emit({ conflict: null, message: null, problem: null, phase: 'syncing' });
    await this.sync();
    return true;
  }

  /**
   * Deletes the account's synced copy (never anything on this device) and stops
   * syncing; the caller signs out. If the delete fails, syncing carries on.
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
    // Back to "never synced": signing in again uploads this device's plan as a first sync.
    const meta = this.loadMeta();
    this.saveMeta({ ...meta, lastSyncedRemoteUpdatedAt: null, syncedFingerprint: null, dirty: false });
    this.held = null;
    return removed;
  }

  // ------------------------------------------------------------------ internals

  private async cycle(): Promise<void> {
    const d = this.deps;
    if (this.held) {
      this.emit({ phase: 'conflict' });
      return;
    }
    if (!d.isOnline()) {
      this.fail({ kind: 'network', message: 'This device is offline.' });
      return;
    }
    this.emit({ phase: 'syncing', message: null, problem: null });

    let staleWrites = 0;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      if (this.stopped) return;

      // Usual case first: this device has changes and has synced before. One conditional write,
      // which only succeeds if the synced copy is still the version this device last saw.
      const before = this.loadMeta();
      const sending = d.getData();
      const sendingPrint = fingerprint(sending);
      if (pass === 0 && before.lastSyncedRemoteUpdatedAt !== null && isDirty(before, sendingPrint)) {
        const written = await d.remote.update(sending, d.schemaVersion, before.lastSyncedRemoteUpdatedAt);
        if (this.stopped) return;
        if (written.ok) {
          this.saveMeta(noteSynced(this.loadMeta(), sendingPrint, written.updatedAt));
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
      const meta = this.loadMeta();
      const local = d.getData();
      const localPrint = fingerprint(local);

      let remoteData: AppData | null = null;
      let remoteError = '';
      let facts: RemoteFacts | null = null;
      if (row) {
        if (row.schemaVersion <= d.schemaVersion) {
          const parsed = d.parse(row.data);
          if (parsed.ok) remoteData = parsed.data;
          else remoteError = parsed.error;
        }
        facts = {
          updatedAt: row.updatedAt,
          schemaVersion: row.schemaVersion,
          valid: remoteData !== null,
          empty: remoteData !== null && isEmptyData(remoteData),
          sameAsLocal: remoteData !== null && fingerprint(remoteData) === localPrint,
        };
      }
      const decision = decideSync(
        { empty: isEmptyData(local), dirty: isDirty(meta, localPrint), lastSynced: meta.lastSyncedRemoteUpdatedAt },
        facts,
        d.schemaVersion,
      );

      switch (decision.action) {
        case 'none':
          this.succeed();
          return;

        case 'adopt':
          if (row) this.saveMeta(noteSynced(meta, localPrint, row.updatedAt));
          this.succeed();
          return;

        case 'push': {
          const written = row
            ? await d.remote.update(local, d.schemaVersion, row.updatedAt)
            : await d.remote.insert(local, d.schemaVersion);
          if (this.stopped) return;
          if (written.ok) {
            this.saveMeta(noteSynced(this.loadMeta(), localPrint, written.updatedAt));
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
          if (!isEmptyData(local) && isEmptyData(remoteData)) {
            // An emptied synced copy is about to clear this device: keep what was here.
            const kept = writeBackup(d.storage, { v: 1, savedAt: d.now(), source: 'device', reason: 'emptied', changedAt: meta.localChangedAt, data: local });
            if (!kept) {
              this.fail({
                kind: 'other',
                message: 'The synced copy is empty, and a backup of the plan on this device could not be saved, so nothing was changed. Export a backup, then try again.',
              });
              return;
            }
          }
          d.applyRemote(remoteData);
          this.saveMeta(noteSynced(meta, fingerprint(remoteData), row.updatedAt));
          this.succeed();
          return;
        }

        case 'conflict': {
          if (!row || !remoteData) throw new Error('sync rule chose the synced copy without one');
          const info: ConflictInfo = {
            reason: decision.reason,
            device: { changedAt: meta.localChangedAt, counts: countsOf(local) },
            synced: { changedAt: row.updatedAt, counts: countsOf(remoteData) },
          };
          this.held = { info, row, data: remoteData };
          this.clearTimers();
          this.emit({ phase: 'conflict', conflict: info, message: null, problem: null, pending: false });
          return;
        }

        case 'refuse': {
          const message =
            decision.reason === 'schema-too-new'
              ? `The synced copy was saved by a newer version of this app (schema ${row?.schemaVersion ?? '?'}; this version reads up to ${d.schemaVersion}). Nothing was changed on this device or in the synced copy. Reload to get the latest version of the app, then sync again.`
              : `The synced copy could not be read (${remoteError.replace(/\.$/, '')}). Nothing was changed on this device, and the synced copy was left as it is.`;
          this.clearTimers();
          this.emit({ phase: 'error', message, problem: 'refused' });
          return;
        }
      }
    }
    // The plan kept changing while uploading; pick it up after the usual pause.
    this.notifyLocalChange();
  }

  private backupFailed(): false {
    this.emit({
      phase: 'conflict',
      problem: 'other',
      message: 'A backup of the other copy could not be saved on this device, so nothing was changed. Free up some browser storage, or export a backup first, then choose again.',
    });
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
      void this.sync();
    }, delay);
  }

  private emit(patch: Partial<EngineState>): void {
    this.state = { ...this.state, ...patch };
    this.deps.onState(this.state);
  }

  /** Read from storage each time (another tab may have synced); fall back to memory when storage is blocked. */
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
