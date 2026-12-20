import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { Dispatch, ReactNode } from 'react';
import type { AppData, YMD } from '../types';
import { currentStreak } from '../lib/checkins';
import { todayYMD } from '../lib/dates';
import { computeElevation, validCheckInWeeks } from '../lib/points';
import type { Elevation } from '../lib/points';
import { initialState, reducer } from '../lib/reducer';
import type { Action, Celebration } from '../lib/reducer';
import { STORAGE_KEY, loadData, parseJson, saveData, writtenByOlderBuild } from '../lib/storage';

interface Store {
  data: AppData;
  dispatch: Dispatch<Action>;
  celebration: Celebration | null;
  /** The camp that was just reached for the first time (not persisted). */
  campReached: { seq: number; index: number } | null;
  today: YMD;
  elevation: Elevation;
  streak: number;
  /** A message when stored data could not be read at start-up. */
  loadWarning: string | null;
  /** True when the last attempt to write to localStorage failed. */
  saveFailed: boolean;
  /** True once another tab running an older build of the app has written the plan. */
  olderTabSeen: boolean;
}

const StoreContext = createContext<Store | null>(null);

function useToday(): YMD {
  const [today, setToday] = useState(() => todayYMD());
  useEffect(() => {
    const refresh = () => setToday(todayYMD());
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  return today;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [loaded] = useState(() => loadData());
  const [state, dispatch] = useReducer(reducer, loaded.data, initialState);
  const [saveFailed, setSaveFailed] = useState(false);
  const [olderTabSeen, setOlderTabSeen] = useState(false);
  const today = useToday();

  // Persist every change (but not the untouched data we just loaded).
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    setSaveFailed(!saveData(state.data));
  }, [state.data]);

  // Keep two open tabs in step with each other.
  const latest = useRef(state.data);
  latest.current = state.data;
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY || event.newValue === null) return;
      // An older build in another tab drops fields it does not know: keep this
      // tab's plan, put it back in storage, and say so, instead of adopting it.
      if (writtenByOlderBuild(event.newValue)) {
        setOlderTabSeen(true);
        setSaveFailed(!saveData(latest.current));
        return;
      }
      const parsed = parseJson(event.newValue);
      if (!parsed.ok) return;
      if (JSON.stringify(parsed.data) === JSON.stringify(latest.current)) return;
      dispatch({ type: 'data/replace', data: parsed.data });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const store = useMemo<Store>(() => {
    return {
      data: state.data,
      dispatch,
      celebration: state.celebration,
      campReached: state.campReached,
      today,
      elevation: computeElevation(state.data),
      streak: currentStreak(validCheckInWeeks(state.data), today),
      loadWarning: loaded.warning,
      saveFailed,
      olderTabSeen,
    };
  }, [state, today, loaded.warning, saveFailed, olderTabSeen]);

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside <StoreProvider>');
  return store;
}
