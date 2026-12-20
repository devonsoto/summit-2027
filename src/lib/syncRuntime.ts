import { createClient } from '@supabase/supabase-js';
import type { AuthChangeEvent, Session, SupabaseClient } from '@supabase/supabase-js';
import { SYNC_AUTH_KEY } from './sync';
import type { SyncConfig } from './sync';
import { SyncEngine } from './syncEngine';
import type { EngineDeps } from './syncEngine';
import { supabaseRemote } from './syncRemote';

/**
 * Everything sync needs once someone signs in: the Supabase library, the
 * engine and the table adapter. This module is only ever reached through the
 * dynamic import in syncLoader.ts, so it is built as a separate chunk that a
 * local-only user never downloads into the page or runs.
 */
export interface SyncRuntime {
  client: SupabaseClient;
  /** An engine for one signed-in account; `remote` is filled in here. */
  createEngine(deps: Omit<EngineDeps, 'remote'>): SyncEngine;
}

export function createRuntime(config: SyncConfig, onAuth: (event: AuthChangeEvent, session: Session | null) => void): SyncRuntime {
  const client = createClient(config.url, config.key, {
    auth: {
      storageKey: SYNC_AUTH_KEY,
      persistSession: true,
      autoRefreshToken: true,
      // Emailed links (confirm, reset password) come back to the app with the result in the address.
      // The implicit flow is used so a link works in whichever browser the mail app opens it in.
      // The app reads that address itself and removes it from the tab's history first (sync.tsx),
      // because the library's own clean-up leaves the tokens one step back in Back.
      detectSessionInUrl: false,
      flowType: 'implicit',
    },
  });
  // Subscribed in the same tick the client is created, so the one-off PASSWORD_RECOVERY event cannot be missed.
  client.auth.onAuthStateChange(onAuth);
  return {
    client,
    createEngine: (deps) =>
      new SyncEngine({
        ...deps,
        remote: supabaseRemote(client, deps.userId),
        checkSession: () => checkSession(client, deps.userId),
        wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      }),
  };
}

/**
 * Asks the auth server who this session belongs to. 'invalid' when it says the session is no
 * good or belongs to someone else; 'unknown' when it could not be asked.
 */
export async function checkSession(client: Pick<SupabaseClient, 'auth'>, userId: string): Promise<'ok' | 'invalid' | 'unknown'> {
  try {
    const { data, error } = await client.auth.getUser();
    if (error) {
      const status = (error as { status?: unknown }).status;
      const unreachable = error.name === 'AuthRetryableFetchError' || status === 0 || status === undefined || (typeof status === 'number' && status >= 500);
      return unreachable ? 'unknown' : 'invalid';
    }
    return data.user?.id === userId ? 'ok' : 'invalid';
  } catch {
    return 'unknown';
  }
}
