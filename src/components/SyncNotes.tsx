import { useSync } from '../state/sync';

/**
 * Three sentences elsewhere in the app say where the plan is kept. Each one
 * reads exactly as it always has while the app is local-only, and tells the
 * truth once the user has signed in to sync.
 */

/** The line in the page footer. */
export function FooterStorageNote() {
  const { user } = useSync();
  return (
    <p>
      {user
        ? 'Summit 2027 · your plan is saved in this browser and synced to your account.'
        : 'Summit 2027 · your plan is stored only in this browser.'}
    </p>
  );
}

/** The line under the Settings heading. */
export function SettingsStorageNote() {
  const { user } = useSync();
  return (
    <p className="muted">
      {user
        ? 'Your plan is saved in this browser. While you are signed in to sync, a copy is also kept in your account.'
        : 'Everything is stored in this browser only. Nothing is sent anywhere.'}
    </p>
  );
}

/** Added to the "replace everything" confirmations (import, reset) while signed in. Renders nothing otherwise. */
export function SyncReplaceNote() {
  const { user } = useSync();
  if (!user) return null;
  return (
    <p>
      <strong>You are signed in to sync.</strong> This will also replace the synced copy, and your other devices will follow the next time they sync.
    </p>
  );
}
