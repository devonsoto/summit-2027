import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppExtras } from './components/AppExtras';
import { CalendarView, DayPanel } from './components/CalendarView';
import { CheckInView } from './components/CheckInView';
import { GoalDetail } from './components/GoalDetail';
import { GoalWizard } from './components/GoalWizard';
import { GoalsView } from './components/GoalsView';
import { Hero } from './components/Hero';
import { IconBook, IconCalendar, IconFlag, IconGear, IconMountain, IconNotebook, IconTarget } from './components/Icons';
import { ProgressView } from './components/ProgressView';
import { RaceForm } from './components/RaceForm';
import { RacesView } from './components/RacesView';
import { ResearchView } from './components/ResearchView';
import { SettingsView } from './components/SettingsView';
import { FooterStorageNote } from './components/SyncNotes';
import { StoreProvider, useStore } from './state/store';
import { UiContext } from './state/ui';
import type { Overlay, Ui, View } from './state/ui';

const NAV: { view: View; label: string; icon: typeof IconTarget }[] = [
  { view: 'goals', label: 'Goals', icon: IconTarget },
  { view: 'races', label: 'Races', icon: IconFlag },
  { view: 'calendar', label: 'Calendar', icon: IconCalendar },
  { view: 'checkin', label: 'Check-in', icon: IconNotebook },
  { view: 'progress', label: 'Progress', icon: IconMountain },
  { view: 'research', label: 'Research', icon: IconBook },
  { view: 'settings', label: 'Settings', icon: IconGear },
];

function viewFromHash(): View {
  const hash = window.location.hash.replace('#', '');
  return NAV.some((n) => n.view === hash) ? (hash as View) : 'goals';
}

function Shell() {
  const { loadWarning, saveFailed, olderTabSeen } = useStore();
  const [view, setViewState] = useState<View>(viewFromHash);
  const [overlay, setOverlay] = useState<Overlay | null>(null);

  const setView = useCallback((next: View) => {
    setViewState(next);
    try {
      window.history.replaceState(null, '', `#${next}`);
    } catch {
      // The hash is a convenience only.
    }
  }, []);

  useEffect(() => {
    const onHash = () => setViewState(viewFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const close = useCallback(() => setOverlay(null), []);
  const ui = useMemo<Ui>(() => ({ view, setView, overlay, open: setOverlay, close }), [view, setView, overlay, close]);

  return (
    <UiContext.Provider value={ui}>
      <a className="skip-link" href="#main">Skip to content</a>
      <Hero />
      <nav className="nav" aria-label="Sections">
        <ul>
          {NAV.map(({ view: v, label, icon: Icon }) => (
            <li key={v}>
              <button type="button" aria-current={view === v ? 'page' : undefined} onClick={() => setView(v)}>
                <Icon /> <span>{label}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <main id="main" tabIndex={-1}>
        {loadWarning && <p className="callout callout-warm" role="alert">{loadWarning}</p>}
        {saveFailed && (
          <p className="callout callout-warm" role="alert">
            Your last change could not be saved to this browser’s storage. Download a backup from Settings so nothing is lost.
          </p>
        )}
        {olderTabSeen && (
          <p className="callout callout-warm" role="alert">
            Another tab or window is running an older version of Summit, and its last save was ignored so it cannot undo your changes here. Reload or close that tab before editing in it.
          </p>
        )}
        {view === 'goals' && <GoalsView />}
        {view === 'races' && <RacesView />}
        {view === 'calendar' && <CalendarView />}
        {view === 'checkin' && <CheckInView />}
        {view === 'progress' && <ProgressView />}
        {view === 'research' && <ResearchView />}
        {view === 'settings' && <SettingsView />}
      </main>

      <footer className="site-foot">
        <FooterStorageNote />
      </footer>

      {overlay?.kind === 'goal-wizard' && (
        <GoalWizard
          initialDeadline={overlay.deadline}
          onClose={() => {
            close();
          }}
        />
      )}
      {overlay?.kind === 'goal-detail' && <GoalDetail key={overlay.id} goalId={overlay.id} onClose={close} />}
      {overlay?.kind === 'race-form' && <RaceForm key={overlay.id ?? 'new'} raceId={overlay.id} initialDate={overlay.date} onClose={close} />}
      {overlay?.kind === 'day' && <DayPanel key={overlay.date} date={overlay.date} onClose={close} />}
    </UiContext.Provider>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <AppExtras>
        <Shell />
      </AppExtras>
    </StoreProvider>
  );
}
