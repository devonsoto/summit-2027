import { registerSW } from 'virtual:pwa-register';

/**
 * Installable-app plumbing: registers the service worker that keeps the app
 * shell available offline, notices when a new version is waiting, and holds on
 * to the browser's install prompt until the user asks for it.
 *
 * Imported once (from components/AppExtras.tsx). State is read with
 * `useSyncExternalStore(pwa.subscribe, pwa.getSnapshot)`.
 */

/** Chrome's install prompt event (not in the DOM typings). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaState {
  /** A newer version has been downloaded and is waiting for a reload. */
  updateReady: boolean;
  /** The browser has offered to install the app (Chrome and Edge, mostly on Android and desktop). */
  canInstall: boolean;
  /** Running from the home screen or as an installed app. */
  installed: boolean;
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

let state: PwaState = { updateReady: false, canInstall: false, installed: isStandalone() };
const listeners = new Set<() => void>();
let installEvent: BeforeInstallPromptEvent | null = null;
let applyUpdate: ((reload?: boolean) => Promise<void>) | null = null;

function set(patch: Partial<PwaState>): void {
  state = { ...state, ...patch };
  for (const listener of [...listeners]) listener();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Keep the prompt for the "Install" button instead of the browser's own banner.
    event.preventDefault();
    installEvent = event as BeforeInstallPromptEvent;
    set({ canInstall: true });
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    set({ canInstall: false, installed: true });
  });

  if ('serviceWorker' in navigator) {
    try {
      applyUpdate = registerSW({
        immediate: true,
        onNeedRefresh: () => set({ updateReady: true }),
        // Registration fails on plain http (other than localhost) and in some private modes: the app simply stays online-only.
        onRegisterError: () => undefined,
      });
    } catch {
      applyUpdate = null;
    }
  }
}

export const pwa = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot(): PwaState {
    return state;
  },
  /** Shows the browser's install prompt. Resolves to whether it was accepted. */
  async install(): Promise<boolean> {
    const event = installEvent;
    if (!event) return false;
    installEvent = null;
    set({ canInstall: false });
    try {
      await event.prompt();
      const choice = await event.userChoice;
      return choice.outcome === 'accepted';
    } catch {
      return false;
    }
  },
  /** Switches to the waiting version and reloads the page. */
  reload(): void {
    set({ updateReady: false });
    if (applyUpdate) void applyUpdate(true);
    else window.location.reload();
  },
  dismissUpdate(): void {
    set({ updateReady: false });
  },
};
