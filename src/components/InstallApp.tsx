import { useState, useSyncExternalStore } from 'react';
import { pwa } from '../pwa';
import { useSync } from '../state/sync';
import '../pwa.css';

/** The "Install on your phone" card in Settings. */
export function InstallApp() {
  const { canInstall, installed } = useSyncExternalStore(pwa.subscribe, pwa.getSnapshot);
  const { configured, user } = useSync();
  const [message, setMessage] = useState<string | null>(null);

  const install = async () => {
    const accepted = await pwa.install();
    setMessage(accepted ? 'Installed. Look for Summit on your home screen.' : 'Not installed. You can do it later from the browser menu.');
  };

  return (
    <div className="card stack install-card" id="install-app">
      <h3>Install on your phone</h3>
      {installed ? (
        <p>You are using the installed app. It opens from your home screen and works offline.</p>
      ) : (
        <p>Add Summit to your home screen and it opens like an app, full screen, and works offline.</p>
      )}

      {canInstall && !installed && (
        <div>
          <button type="button" className="button button-primary" onClick={() => void install()}>Install Summit</button>
        </div>
      )}
      <p role="status" className="small">{message}</p>

      {!installed && (
        <dl className="install-steps">
          <div>
            <dt>iPhone or iPad (Safari)</dt>
            <dd>Tap the <strong>Share</strong> button, then <strong>Add to Home Screen</strong>.</dd>
          </div>
          <div>
            <dt>Android (Chrome)</dt>
            <dd>Open the <strong>⋮</strong> menu, then tap <strong>Install app</strong> (on some phones, <strong>Add to Home screen</strong>).</dd>
          </div>
        </dl>
      )}

      <p className="small muted">
        The installed app keeps its own copy of your plan, separate from the browser tab.{' '}
        {!configured
          ? 'To bring your plan across, download a backup here and restore it there.'
          : user
            ? 'Sign in there with the same account and your plan follows you.'
            : 'To bring your plan across, sign in to sync on both (see “Sync across devices”), or download a backup here and restore it there.'}
      </p>
    </div>
  );
}
