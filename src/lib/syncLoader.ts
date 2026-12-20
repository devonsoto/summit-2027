import type { SyncConfig } from './sync';
import type { SyncRuntime } from './syncRuntime';

/**
 * The doorway to the lazily loaded sync code (see syncRuntime.ts), plus a small
 * store of who is signed in that React can subscribe to.
 */

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthSnapshot {
  /** False until the client has reported whether a session exists. */
  known: boolean;
  user: AuthUser | null;
  /** True after a "reset password" link was opened: the app should ask for a new password. */
  recovery: boolean;
}

let snapshot: AuthSnapshot = { known: false, user: null, recovery: false };
/** Set while a "reset password" link's session is being handed to the client (see sync.tsx). */
let expectingRecovery = false;
const listeners = new Set<() => void>();
let loading: Promise<SyncRuntime> | null = null;

function publish(next: AuthSnapshot): void {
  const same =
    next.known === snapshot.known && next.recovery === snapshot.recovery &&
    next.user?.id === snapshot.user?.id && next.user?.email === snapshot.user?.email;
  if (same) return;
  snapshot = next;
  for (const listener of [...listeners]) listener();
}

/** Loads the sync code and creates the client once; a failed load (offline) can be retried. */
export function loadSyncRuntime(config: SyncConfig): Promise<SyncRuntime> {
  loading ??= import('./syncRuntime')
    .then(({ createRuntime }) =>
      createRuntime(config, (event, session) => {
        const user = session?.user ? { id: session.user.id, email: session.user.email ?? '' } : null;
        const fromResetLink = expectingRecovery && user !== null && event === 'SIGNED_IN';
        if (fromResetLink) expectingRecovery = false;
        publish({ known: true, user, recovery: (snapshot.recovery && user !== null) || event === 'PASSWORD_RECOVERY' || fromResetLink });
      }),
    )
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

export const authStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot(): AuthSnapshot {
    return snapshot;
  },
  clearRecovery(): void {
    publish({ ...snapshot, recovery: false });
  },
  /** The next sign-in comes from a "reset password" link, so it should open the new-password dialog. */
  expectRecovery(expect: boolean): void {
    expectingRecovery = expect;
  },
};
