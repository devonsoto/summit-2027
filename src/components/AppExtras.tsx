import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { pwa } from '../pwa';
import { SyncProvider } from '../state/sync';
import { SyncDialogs } from './SyncDialogs';
import '../pwa.css';

/** "A new version is available": quiet, bottom of the screen, never interrupts. */
function UpdatePrompt() {
  const { updateReady } = useSyncExternalStore(pwa.subscribe, pwa.getSnapshot);
  return (
    <div className="pwa-update" role="status" aria-live="polite">
      {updateReady && (
        <p>
          <span>A new version of Summit is available.</span>
          <button type="button" className="button button-primary" onClick={() => pwa.reload()}>Reload</button>
          <button type="button" className="button" onClick={() => pwa.dismissUpdate()}>Later</button>
        </p>
      )}
    </div>
  );
}

/**
 * Everything the app gained without its existing files having to know about it:
 * the sync provider (used by the header chip and Settings), the dialogs sync
 * raises on its own, the service-worker registration and its update prompt.
 * Wraps the shell, inside <StoreProvider>.
 */
export function AppExtras({ children }: { children: ReactNode }) {
  return (
    <SyncProvider>
      {children}
      <SyncDialogs />
      <UpdatePrompt />
    </SyncProvider>
  );
}
