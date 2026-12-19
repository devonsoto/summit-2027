import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppData } from '../types';
import { SYNC_TABLE, classifyError } from './sync';
import type { SyncFailure } from './sync';

/** The synced copy as the service returned it. `data` is unvalidated. */
export interface RemoteRow {
  data: unknown;
  schemaVersion: number;
  updatedAt: string;
}

export type Fetched = { ok: true; row: RemoteRow | null } | { ok: false; failure: SyncFailure };
/** `stale`: the synced copy was not in the state the caller expected, so nothing was written. */
export type Written = { ok: true; updatedAt: string } | { ok: false; stale: true } | { ok: false; stale: false; failure: SyncFailure };
export type Removed = { ok: true } | { ok: false; failure: SyncFailure };

/** The four things sync does with the one row an account owns. */
export interface RemoteStore {
  fetch(): Promise<Fetched>;
  /** Creates the row. `stale` when a row already exists. */
  insert(data: AppData, schemaVersion: number): Promise<Written>;
  /** Replaces the row only if its `updated_at` still equals `expectedUpdatedAt`; `stale` otherwise. */
  update(data: AppData, schemaVersion: number, expectedUpdatedAt: string): Promise<Written>;
  remove(): Promise<Removed>;
}

/** `message` is read by name because it is not an enumerable property on Error objects. */
function fail(error: unknown, status?: number): SyncFailure {
  if (typeof error !== 'object' || error === null) return classifyError({ message: String(error), status });
  const e = error as { message?: unknown; code?: unknown; status?: unknown };
  return classifyError({ message: e.message, code: e.code, status: status ?? e.status });
}

/**
 * `planner_state` through the Supabase client. Row-level security limits every
 * statement to the signed-in user's own row; the `user_id` filters repeat that.
 *
 * Writes are compare-and-swap rather than a blind upsert, so a copy that another
 * device changed a moment ago can never be overwritten without the conflict rule
 * seeing it: `insert` fails if a row exists, `update` only matches the
 * `updated_at` this device last saw.
 */
export function supabaseRemote(client: SupabaseClient, userId: string): RemoteStore {
  const table = () => client.from(SYNC_TABLE);
  return {
    async fetch() {
      try {
        const { data, error, status } = await table().select('data, schema_version, updated_at').eq('user_id', userId).maybeSingle();
        if (error) return { ok: false, failure: fail(error, status) };
        if (!data) return { ok: true, row: null };
        const row = data as { data?: unknown; schema_version?: unknown; updated_at?: unknown };
        if (typeof row.updated_at !== 'string' || typeof row.schema_version !== 'number') {
          return { ok: false, failure: { kind: 'other', message: 'The sync service returned a row this app cannot read.' } };
        }
        return { ok: true, row: { data: row.data, schemaVersion: row.schema_version, updatedAt: row.updated_at } };
      } catch (error) {
        return { ok: false, failure: fail(error) };
      }
    },

    async insert(doc, schemaVersion) {
      try {
        const { data, error, status } = await table()
          // `user_id` is left to the column default (auth.uid()), so the server, not this code, says whose row it is.
          .insert({ data: doc, schema_version: schemaVersion })
          .select('updated_at');
        if (error) {
          // 23505 = unique violation: another device created the row first.
          if (error.code === '23505' || status === 409) return { ok: false, stale: true };
          return { ok: false, stale: false, failure: fail(error, status) };
        }
        const updatedAt = (data as { updated_at?: unknown }[] | null)?.[0]?.updated_at;
        if (typeof updatedAt !== 'string') return { ok: false, stale: true };
        return { ok: true, updatedAt };
      } catch (error) {
        return { ok: false, stale: false, failure: fail(error) };
      }
    },

    async update(doc, schemaVersion, expectedUpdatedAt) {
      try {
        const { data, error, status } = await table()
          .update({ data: doc, schema_version: schemaVersion })
          .eq('user_id', userId)
          .eq('updated_at', expectedUpdatedAt)
          .select('updated_at');
        if (error) return { ok: false, stale: false, failure: fail(error, status) };
        // No row matched: it was changed, or deleted, since this device last saw it.
        const updatedAt = (data as { updated_at?: unknown }[] | null)?.[0]?.updated_at;
        if (typeof updatedAt !== 'string') return { ok: false, stale: true };
        return { ok: true, updatedAt };
      } catch (error) {
        return { ok: false, stale: false, failure: fail(error) };
      }
    },

    async remove() {
      try {
        const { error, status } = await table().delete().eq('user_id', userId);
        if (error) return { ok: false, failure: fail(error, status) };
        return { ok: true };
      } catch (error) {
        return { ok: false, failure: fail(error) };
      }
    },
  };
}
