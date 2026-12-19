import { createContext, useContext } from 'react';
import type { YMD } from '../types';

export type View = 'goals' | 'races' | 'calendar' | 'checkin' | 'progress' | 'research' | 'settings';

/** The one dialog that can be open at a time. */
export type Overlay =
  | { kind: 'goal-wizard'; deadline?: YMD }
  | { kind: 'goal-detail'; id: string }
  | { kind: 'race-form'; id?: string; date?: YMD }
  | { kind: 'day'; date: YMD };

export interface Ui {
  view: View;
  setView: (view: View) => void;
  overlay: Overlay | null;
  open: (overlay: Overlay) => void;
  close: () => void;
}

export const UiContext = createContext<Ui | null>(null);

export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error('useUi must be used inside the app shell');
  return ui;
}
