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
      detectSessionInUrl: true,
      flowType: 'implicit',
    },
  });
  // Subscribed in the same tick the client is created, so the one-off PASSWORD_RECOVERY event cannot be missed.
  client.auth.onAuthStateChange(onAuth);
  return {
    client,
    createEngine: (deps) => new SyncEngine({ ...deps, remote: supabaseRemote(client, deps.userId) }),
  };
}
