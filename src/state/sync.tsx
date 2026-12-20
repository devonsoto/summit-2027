import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { parseAppData, parseJson, saveData } from '../lib/storage';
import type { StorageLike } from '../lib/storage';
import {
  STATUS_LABEL, SYNC_AUTH_KEY, UNREADABLE_PLAN_KEY, addressWithoutAuthParams, authLinkError, authMessage, deleteBackup, fingerprint, inspectStoredPlan,
  markBackupExported, noteLocalChange, readBackups, readMeta, readSyncConfig, readUnreadBackups, startupHold, statusOf,
  readAuthLink, unreadableCopyIsStale, urlHasAuthParams, writeMeta,
} from '../lib/sync';
import type { AuthLink, SyncBackup, SyncStatus, UnreadBackup } from '../lib/sync';
import type { ConflictInfo, EngineState, SyncEngine } from '../lib/syncEngine';
import { authStore, loadSyncRuntime } from '../lib/syncLoader';
import type { AuthUser } from '../lib/syncLoader';
import type { SyncRuntime } from '../lib/syncRuntime';
import { SCHEMA_VERSION } from '../types';
import { useStore } from './store';

/** What an account action reports back to the form that started it. */
export type Outcome = { ok: true; message: string } | { ok: false; error: string };

export interface Sync {
  /** False when the app was built without the two sync settings: it is then local-only, as before. */
  configured: boolean;
  status: SyncStatus;
  /** The status in words, for the header chip. */
  label: string;
  /** More about an offline, error or paused state; null otherwise. */
  detail: string | null;
  user: AuthUser | null;
  /** When this device last confirmed it matches the synced copy (ISO time), or null. */
  lastCheckedAt: string | null;
  /** A conflict waiting for a choice, and whether its dialog is showing. */
  conflict: ConflictInfo | null;
  conflictOpen: boolean;
  openConflict: () => void;
  closeConflict: () => void;
  /** 'sign-out' (offered when the plan here came from another account) changes nothing and signs out. */
  resolveConflict: (keep: 'device' | 'synced' | 'sign-out') => Promise<boolean>;
  /** Copies sync has set aside on this device, oldest first. Nothing removes one except deleteBackup. */
  backups: SyncBackup[];
  /** Call after the user has confirmed. */
  deleteBackup: (id: string) => void;
  /** Call once a backup has been downloaded. */
  markBackupExported: (id: string) => void;
  /** Backups on this device that this version of the app cannot read; kept untouched until the user deletes them. */
  unreadBackups: UnreadBackup[];
  /**
   * Set when sync is waiting for the user: the plan stored on this device could not be read
   * ('unreadable'), or was gone although this device had synced one ('missing').
   */
  hold: 'unreadable' | 'missing' | null;
  /** The unreadable text, for download, if it is still available. */
  unreadablePlan: () => string | null;
  /** The user has dealt with the unreadable plan: sync may run again, asking before it moves anything. */
  resumeSync: () => void;
  /** Something sync did by itself that the user should know (e.g. it turned itself off), until dismissed. */
  notice: string | null;
  dismissNotice: () => void;
  /** True after a reset-password link was opened. */
  recovery: boolean;
  dismissRecovery: () => void;
  /** The message from an emailed link that did not work, until dismissed. */
  linkError: string | null;
  dismissLinkError: () => void;
  signIn: (email: string, password: string) => Promise<Outcome>;
  signUp: (email: string, password: string) => Promise<Outcome>;
  sendPasswordReset: (email: string) => Promise<Outcome>;
  setNewPassword: (password: string) => Promise<Outcome>;
  signOut: () => Promise<Outcome>;
  deleteSyncedCopy: () => Promise<Outcome>;
  syncNow: () => void;
  /** Starts loading the sync code ahead of a sign-in, so the first submit does not wait for it. */
  prepare: () => void;
}

const config = readSyncConfig(import.meta.env);
const openedWithLink = typeof window !== 'undefined' && urlHasAuthParams(window.location.hash, window.location.search);
const initialLinkError = typeof window !== 'undefined' ? authLinkError(window.location.hash, window.location.search) : null;
/**
 * An emailed link's tokens, read once and then removed from the address with
 * replaceState, so the entry with the tokens in it is replaced in the tab's history
 * instead of staying one step back. They are handed to the client in SyncProvider.
 */
let pendingLink: AuthLink | null = null;
if (typeof window !== 'undefined' && openedWithLink) {
  pendingLink = readAuthLink(window.location.hash);
  try {
    const { pathname, search, hash } = window.location;
    window.history.replaceState(window.history.state, '', addressWithoutAuthParams(pathname, search, hash));
  } catch {
    // An address that cannot be rewritten still signs in; only the history clean-up is lost.
  }
}

const UNREACHABLE = 'The sync service could not be loaded. Check your connection and try again.';
const NOT_CONFIGURED = 'Sync is not set up for this copy of the app.';

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function hasStoredSession(): boolean {
  try {
    return browserStorage()?.getItem(SYNC_AUTH_KEY) != null;
  } catch {
    return false;
  }
}

/** Emailed links return to this address: the app itself, without any hash. */
function returnAddress(): string {
  return window.location.origin + window.location.pathname;
}

/** Looked at once, before anything can overwrite it: can the plan stored on this device be read? */
const storedAtStartup = config ? inspectStoredPlan(browserStorage(), parseJson) : ({ state: 'missing' } as const);
/** Unreadable, or gone although this device had synced a plan: either way sync waits for the user. */
const holdAtStartup = config ? startupHold(browserStorage(), parseJson) : null;
if (holdAtStartup !== null) {
  // Remembered on disk, so the hold outlives a reload even after the app has saved a new plan.
  const storage = browserStorage();
  writeMeta(storage, { ...readMeta(storage), hold: holdAtStartup });
}

const SyncContext = createContext<Sync | null>(null);

/**
 * Optional sync. Must sit inside <StoreProvider>. It watches the plan the store
 * holds, and replaces it only through the store's existing `data/replace`
 * action. Without the two build settings it does nothing at all.
 */
export function SyncProvider({ children }: { children: ReactNode }) {
  const { data, dispatch } = useStore();
  const auth = useSyncExternalStore(authStore.subscribe, authStore.getSnapshot);
  const [runtime, setRuntime] = useState<SyncRuntime | null>(null);
  // A session saved earlier, or an emailed link in the address, means the client is needed straight away.
  const [restoring] = useState(() => config !== null && (openedWithLink || hasStoredSession()));
  const [loadFailed, setLoadFailed] = useState(false);
  const [engineState, setEngineState] = useState<EngineState | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [backupSeq, setBackupSeq] = useState(0);
  const [linkError, setLinkError] = useState(initialLinkError);
  const [hold, setHold] = useState<'unreadable' | 'missing' | null>(() => (config === null ? null : holdAtStartup ?? readMeta(browserStorage()).hold));
  const [notice, setNotice] = useState<string | null>(null);
  const engineRef = useRef<SyncEngine | null>(null);
  /** True while this device's own "Delete synced copy" is running, which reports its own result. */
  const ownDelete = useRef(false);
  const user = auth.user;
  const userId = user?.id ?? null;

  const dataRef = useRef(data);
  dataRef.current = data;

  const ensureRuntime = useCallback(async (): Promise<SyncRuntime> => {
    if (!config) throw new Error(NOT_CONFIGURED);
    const loaded = await loadSyncRuntime(config);
    setRuntime(loaded);
    setLoadFailed(false);
    return loaded;
  }, []);

  // Restore a saved session (or read an emailed link) at start-up; try again when the connection returns.
  useEffect(() => {
    if (!restoring) return;
    let cancelled = false;
    const attempt = () => {
      ensureRuntime()
        .then(async (loaded) => {
          // Hand an emailed link's session to the client once; kept for a retry while offline.
          const link = pendingLink;
          if (!link?.tokens) return;
          authStore.expectRecovery(link.recovery);
          const { error } = await loaded.client.auth.setSession(link.tokens);
          if (!error) {
            pendingLink = null;
            return;
          }
          authStore.expectRecovery(false);
          if (error.name === 'AuthRetryableFetchError') return;
          pendingLink = null;
          if (!cancelled) setLinkError('That link has expired or has already been used.');
        })
        .catch(() => {
          if (!cancelled) setLoadFailed(true);
        });
    };
    attempt();
    window.addEventListener('online', attempt);
    return () => {
      cancelled = true;
      window.removeEventListener('online', attempt);
    };
  }, [restoring, ensureRuntime]);

  // Remember when the plan last changed on this device, signed in or not, so a later sync knows there is something to send.
  const lastPrint = useRef<string | null>(null);
  useEffect(() => {
    if (!config) return;
    const print = fingerprint(data);
    const previous = lastPrint.current;
    lastPrint.current = print;
    if (previous === null || previous === print) return;
    // A replacement the engine asked for is not a change made here; it is only now recorded as synced.
    if (engineRef.current?.confirmApplied(print)) return;
    const storage = browserStorage();
    const meta = readMeta(storage);
    const next = noteLocalChange(meta, print, new Date().toISOString());
    if (next === meta) return; // the change came from sync itself (in another tab)
    writeMeta(storage, next);
    engineRef.current?.notifyLocalChange(print);
  }, [data]);

  // One engine per signed-in account.
  useEffect(() => {
    if (!runtime || userId === null || hold !== null) return;
    const engine = runtime.createEngine({
      userId,
      storage: browserStorage(),
      getData: () => dataRef.current,
      applyRemote: (next, expected) => {
        if (expected !== undefined) {
          // An automatic pull: the store only makes the replacement if the plan is still the one the engine
          // compared (an action dispatched in the meantime wins), and the engine records the sync only when
          // the effect above sees the new plan arrive.
          dispatch({ type: 'data/replace', data: next, expect: expected });
          return 'pending';
        }
        // The user chose in a dialog. Saved first, so the bookkeeping written straight afterwards never
        // describes a plan that is not on disk.
        saveData(next);
        dataRef.current = next;
        dispatch({ type: 'data/replace', data: next });
        return undefined;
      },
      parse: parseAppData,
      schemaVersion: SCHEMA_VERSION,
      isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
      now: () => new Date().toISOString(),
      onState: (state) => {
        setEngineState(state);
        setBackupSeq((n) => n + 1);
      },
    });
    engineRef.current = engine;
    void engine.start();

    // Pull when the app comes back into view or the connection returns.
    let lastWake = Date.now();
    const wake = (event: Event) => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (event.type !== 'online' && event.type !== 'offline' && now - lastWake < 2000) return;
      lastWake = now;
      void engine.sync();
    };
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    window.addEventListener('offline', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      engine.stop();
      if (engineRef.current === engine) engineRef.current = null;
      setEngineState(null);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [runtime, userId, dispatch, hold]);

  // A new conflict opens its dialog; it can be put off and reopened from Settings or the chip.
  const conflict = engineState?.conflict ?? null;
  useEffect(() => {
    setConflictOpen(conflict !== null);
  }, [conflict]);

  const backups = useMemo(
    () => (config ? readBackups(browserStorage(), parseAppData) : []),
    // Re-read whenever the engine reports (it is the only one that adds) or the user deletes or exports one.
    [backupSeq],
  );

  const unreadBackups = useMemo(() => (config ? readUnreadBackups(browserStorage(), parseAppData) : []), [backupSeq]);

  // Once a hold has been settled (resumed, synced, a readable plan stored again), the kept copy of the
  // unreadable text has done its job.
  const settled = engineState?.phase === 'idle' && hold === null;
  useEffect(() => {
    if (!settled) return;
    const storage = browserStorage();
    try {
      if (storage?.getItem(UNREADABLE_PLAN_KEY) != null && unreadableCopyIsStale(storage, parseJson)) storage.removeItem(UNREADABLE_PLAN_KEY);
    } catch {
      // Left in place.
    }
  }, [settled, engineState?.lastCheckedAt]);

  // Sync ended by itself (the synced copy was deleted elsewhere): go back to local-only and say why.
  const ended = engineState?.phase === 'ended' ? engineState.message : null;
  useEffect(() => {
    if (ended === null || !runtime) return;
    if (!ownDelete.current) setNotice(ended);
    runtime.client.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }, [ended, runtime]);

  const sync = useMemo<Sync>(() => {
    const run = async (work: (c: SyncRuntime['client']) => Promise<Outcome>): Promise<Outcome> => {
      if (!config) return { ok: false, error: NOT_CONFIGURED };
      let loaded: SyncRuntime;
      try {
        loaded = await ensureRuntime();
      } catch {
        return { ok: false, error: UNREACHABLE };
      }
      try {
        return await work(loaded.client);
      } catch (error) {
        return { ok: false, error: authMessage(error as { message?: unknown }) };
      }
    };

    const status = statusOf({
      configured: config !== null,
      signedIn: userId !== null,
      restoring: restoring && !auth.known,
      loadFailed,
      engine: runtime ? engineState : null,
      held: hold !== null,
    });
    let detail = engineState?.message ?? null;
    if (userId === null) detail = restoring && !auth.known && loadFailed ? 'Sync could not start because the device is offline. Your plan is saved on this device.' : null;
    if (hold === 'unreadable') detail = 'The plan saved on this device could not be read when the app started, so sync is paused to protect your synced copy.';
    if (hold === 'missing') detail = 'The plan saved on this device was missing when the app started, so sync is paused to protect your synced copy.';

    return {
      configured: config !== null,
      status,
      label: STATUS_LABEL[status],
      detail,
      user,
      lastCheckedAt: engineState?.lastCheckedAt ?? null,
      conflict,
      conflictOpen,
      openConflict: () => setConflictOpen(true),
      closeConflict: () => setConflictOpen(false),
      resolveConflict: async (keep) => {
        if (keep === 'sign-out') {
          // Nothing is moved either way; the other account's bookkeeping on this device is left as it was.
          const out = await runtime?.client.auth.signOut({ scope: 'local' }).catch(() => null);
          const done = out !== null && authStore.getSnapshot().user === null;
          if (done) setNotice('Signed out. The plan on this device was left as it is, and nothing was uploaded.');
          return done;
        }
        const done = (await engineRef.current?.resolveConflict(keep)) ?? false;
        setBackupSeq((n) => n + 1);
        return done;
      },
      backups,
      deleteBackup: (id) => {
        deleteBackup(browserStorage(), parseAppData, id);
        setBackupSeq((n) => n + 1);
        // Room has been made: let a sync that was waiting for it carry on.
        if (engineRef.current?.getState().problem === 'backups-full') void engineRef.current.sync();
      },
      markBackupExported: (id) => {
        markBackupExported(browserStorage(), parseAppData, id);
        setBackupSeq((n) => n + 1);
        if (engineRef.current?.getState().problem === 'backups-full') void engineRef.current.sync();
      },
      unreadBackups,
      hold,
      unreadablePlan: () => {
        if (hold !== 'unreadable' && storedAtStartup.state !== 'unreadable') return null;
        try {
          return browserStorage()?.getItem(UNREADABLE_PLAN_KEY) ?? (storedAtStartup.state === 'unreadable' ? storedAtStartup.raw : null);
        } catch {
          return storedAtStartup.state === 'unreadable' ? storedAtStartup.raw : null;
        }
      },
      resumeSync: () => {
        const storage = browserStorage();
        // From here on sync runs, but until one sync has completed it asks before reconciling two differing plans.
        writeMeta(storage, { ...readMeta(storage), hold: null, ask: 'unreadable' });
        setHold(null);
      },
      notice,
      dismissNotice: () => setNotice(null),
      recovery: auth.recovery,
      dismissRecovery: () => authStore.clearRecovery(),
      linkError,
      dismissLinkError: () => {
        setLinkError(null);
        try {
          // Drop the failed link's details from the address so a reload does not show the message again.
          window.history.replaceState(null, '', window.location.pathname);
        } catch {
          // The address is a convenience only.
        }
      },

      signIn: (email, password) =>
        run(async (c) => {
          const { error } = await c.auth.signInWithPassword({ email, password });
          if (error) return { ok: false, error: authMessage(error) };
          return { ok: true, message: 'Signed in.' };
        }),

      signUp: (email, password) =>
        run(async (c) => {
          const { data: result, error } = await c.auth.signUp({ email, password, options: { emailRedirectTo: returnAddress() } });
          if (error) return { ok: false, error: authMessage(error) };
          if (result.session) return { ok: true, message: 'Account created. You are signed in.' };
          return {
            ok: true,
            message: `Almost there. A confirmation link has been sent to ${email}. Open it, then come back here and sign in. (If you already have an account with this address, just sign in.)`,
          };
        }),

      sendPasswordReset: (email) =>
        run(async (c) => {
          const { error } = await c.auth.resetPasswordForEmail(email, { redirectTo: returnAddress() });
          if (error) return { ok: false, error: authMessage(error) };
          return {
            ok: true,
            message: `If there is an account for ${email}, a link to set a new password is on its way. Open it and choose a new password (on an iPhone the link opens in Safari rather than the home-screen app, which is fine), then sign in here with the new password.`,
          };
        }),

      setNewPassword: (password) =>
        run(async (c) => {
          const { error } = await c.auth.updateUser({ password });
          if (error) return { ok: false, error: authMessage(error) };
          return { ok: true, message: 'Your password has been changed. Use the new one to sign in on your other devices.' };
        }),

      signOut: () =>
        run(async (c) => {
          // 'local' ends the session on this device only (other devices stay signed in) and works offline.
          const { error } = await c.auth.signOut({ scope: 'local' });
          if (error && authStore.getSnapshot().user !== null) return { ok: false, error: authMessage(error) };
          return { ok: true, message: 'Signed out. Your plan is still on this device; it is no longer being synced from here.' };
        }),

      deleteSyncedCopy: () =>
        run(async (c) => {
          const engine = engineRef.current;
          if (!engine) return { ok: false, error: 'Sign in first.' };
          ownDelete.current = true;
          const removed = await engine.deleteRemote();
          if (!removed.ok) ownDelete.current = false;
          if (!removed.ok) return { ok: false, error: `${removed.failure.message} The synced copy was not deleted.` };
          // The engine has ended and will not upload again, whatever happens to the sign-out below.
          await c.auth.signOut({ scope: 'local' }).catch(() => undefined);
          if (authStore.getSnapshot().user !== null) {
            return { ok: false, error: 'The synced copy was deleted, but this device could not be signed out. Press Sign out to finish. Nothing will be uploaded in the meantime.' };
          }
          return {
            ok: true,
            message: 'The synced copy was deleted and this device was signed out. Your plan is still on this device.',
          };
        }),

      syncNow: () => {
        void engineRef.current?.syncNow();
      },
      prepare: () => {
        if (config) ensureRuntime().catch(() => undefined);
      },
    };
  }, [auth.known, auth.recovery, backups, unreadBackups, runtime, conflict, conflictOpen, engineState, ensureRuntime, linkError, loadFailed, restoring, user, userId, hold, notice]);

  return <SyncContext.Provider value={sync}>{children}</SyncContext.Provider>;
}

export function useSync(): Sync {
  const sync = useContext(SyncContext);
  if (!sync) throw new Error('useSync must be used inside <SyncProvider>');
  return sync;
}
