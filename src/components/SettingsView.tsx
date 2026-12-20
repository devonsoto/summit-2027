import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { normaliseBirthday } from '../lib/calendar';
import { MONTH_NAMES, YEAR, daysInMonth } from '../lib/dates';
import { POINTS } from '../lib/points';
import { parseJson, serialise } from '../lib/storage';
import { useStore } from '../state/store';
import { emptyData } from '../types';
import type { AppData } from '../types';
import { IconDownload, IconTrash, IconUpload } from './Icons';
import { InstallApp } from './InstallApp';
import { ConfirmDialog } from './Modal';
import { SettingsStorageNote, SyncReplaceNote } from './SyncNotes';
import { SyncSettings } from './SyncSettings';

const pad2 = (n: number) => String(n).padStart(2, '0');
const MAX_IMPORT_BYTES = 5_000_000;

function summary(data: AppData): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  return `${n(data.goals.length, 'goal', 'goals')}, ${n(data.races.length, 'race', 'races')} and ${n(data.checkIns.length, 'check-in', 'check-ins')}`;
}

export function SettingsView() {
  const { data, dispatch, today } = useStore();
  const fileInput = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<AppData | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const [birthMonth, birthDay] = data.settings.birthday ? data.settings.birthday.split('-').map(Number) : [0, 0];
  const month = birthMonth ?? 0;
  const day = birthDay ?? 0;
  const [draftMonth, setDraftMonth] = useState(month);
  const shownMonth = month || draftMonth;

  const setBirthday = (m: number, d: number) => {
    dispatch({ type: 'settings/update', patch: { birthday: m && d ? normaliseBirthday(`${pad2(m)}-${pad2(d)}`) : null } });
  };

  const exportJson = () => {
    try {
      const blob = new Blob([serialise(data)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `summit-2027-backup-${today}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`Backup downloaded: ${summary(data)}.`);
    } catch {
      setMessage('The backup could not be downloaded in this browser.');
    }
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    setMessage(null);
    setImportError(null);
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setImportError('That file is too large to be a Summit 2027 backup.');
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setImportError('The file could not be read.');
      return;
    }
    const result = parseJson(text);
    if (result.ok) setPendingImport(result.data);
    else setImportError(result.error);
  };

  return (
    <section aria-labelledby="settings-h">
      <div className="view-head">
        <div>
          <h2 id="settings-h">Settings</h2>
          <SettingsStorageNote />
        </div>
      </div>

      <div className="settings-grid">
        <SyncSettings />
        <InstallApp />
        <div className="card stack">
          <h3>Backup</h3>
          <p>Your plan lives in this browser on this device. Download a backup now and then, and use it to move the plan to another browser or phone.</p>
          <div className="button-row">
            <button type="button" className="button button-primary" onClick={exportJson}>
              <IconDownload /> Download backup
            </button>
            <button type="button" className="button" onClick={() => fileInput.current?.click()}>
              <IconUpload /> Restore from backup
            </button>
            <input ref={fileInput} type="file" accept="application/json,.json" className="visually-hidden" tabIndex={-1} aria-label="Choose a backup file to restore" onChange={(e) => void onFile(e)} />
          </div>
          <p role="status" className="small">{message}</p>
          {importError && <p role="alert" className="error">{importError}</p>}
        </div>

        <div className="card stack">
          <h3>Birthday</h3>
          <p>Optional. Your birthday is marked on the calendar as a fresh-start date. Only the day and month are stored.</p>
          <div className="field-row">
            <div className="field">
              <label htmlFor="set-bmonth">Month</label>
              <select
                id="set-bmonth" value={shownMonth}
                onChange={(e) => {
                  const m = Number(e.target.value);
                  setDraftMonth(m);
                  if (m === 0) setBirthday(0, 0);
                  else if (day) setBirthday(m, Math.min(day, daysInMonth(YEAR, m)));
                }}
              >
                <option value={0}>Not set</option>
                {MONTH_NAMES.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="set-bday">Day</label>
              <select id="set-bday" value={day} disabled={shownMonth === 0} onChange={(e) => setBirthday(shownMonth, Number(e.target.value))}>
                <option value={0}>Not set</option>
                {Array.from({ length: shownMonth ? daysInMonth(YEAR, shownMonth) : 31 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>{i + 1}</option>
                ))}
              </select>
            </div>
          </div>
          {shownMonth === 2 && <p className="help">2027 is not a leap year, so 29 February is not offered.</p>}
        </div>

        <div className="card stack">
          <h3>How elevation is scored</h3>
          <ul className="plain-list">
            <li><strong>{POINTS.goal}</strong> points for each goal achieved</li>
            <li><strong>{POINTS.race}</strong> points for each race finished</li>
            <li><strong>{POINTS.milestone}</strong> point for each milestone ticked off</li>
            <li><strong>{POINTS.checkIn}</strong> point for each weekly check-in (52 in the year)</li>
          </ul>
          <p className="small muted">
            The mountain is built in proportion to points earned out of everything currently planned. Undoing something takes its points back. Archived goals that were not achieved, and races marked DNS / DNF, are left out of the plan.
          </p>
        </div>

        <div className="card stack">
          <h3>Start over</h3>
          <p>Delete every goal, race and check-in from this browser. Download a backup first if you might want them again.</p>
          <div>
            <button type="button" className="button button-danger-quiet" onClick={() => setConfirmReset(true)}>
              <IconTrash /> Reset everything
            </button>
          </div>
        </div>
      </div>

      {pendingImport && (
        <ConfirmDialog
          title="Replace your plan with this backup?"
          confirmLabel="Replace my plan"
          onCancel={() => setPendingImport(null)}
          onConfirm={() => {
            dispatch({ type: 'data/replace', data: pendingImport });
            setMessage(`Restored ${summary(pendingImport)}.`);
            setDraftMonth(0);
            setPendingImport(null);
          }}
        >
          <p>The file contains {summary(pendingImport)}.</p>
          <p>It will replace what is in this browser now: {summary(data)}. This cannot be undone.</p>
          <SyncReplaceNote />
        </ConfirmDialog>
      )}

      {confirmReset && (
        <ConfirmDialog
          title="Reset everything?"
          confirmLabel="Delete everything"
          danger
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => {
            dispatch({ type: 'data/replace', data: emptyData() });
            setMessage('Everything was reset.');
            setDraftMonth(0);
            setConfirmReset(false);
          }}
        >
          <p>This deletes {summary(data)} from this browser, and the mountain goes back to a blueprint. This cannot be undone.</p>
          <SyncReplaceNote />
        </ConfirmDialog>
      )}
    </section>
  );
}
