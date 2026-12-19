import { useSync } from '../state/sync';
import { useUi } from '../state/ui';
import '../sync.css';

/**
 * The sync status, in words, in the header. Pressing it opens the sync section
 * in Settings (or the "which version?" dialog when sync is waiting for a choice).
 */
export function SyncChip() {
  const { status, label, conflict, openConflict } = useSync();
  const { setView } = useUi();

  const open = () => {
    if (conflict) {
      openConflict();
      return;
    }
    setView('settings');
    // The section is rendered by the view change, so look for it on the next frame.
    window.requestAnimationFrame(() => {
      document.getElementById('sync-settings')?.scrollIntoView({ block: 'start' });
    });
  };

  return (
    <button type="button" className={`sync-chip sync-chip-${status}`} onClick={open} aria-label={`Sync: ${label}. Open sync settings.`}>
      <span className="sync-chip-dot" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
