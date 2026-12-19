/**
 * Where the mountain's view angle is remembered. It lives under its own key,
 * outside the plan, because turning the mountain is not a change to the plan
 * (and so must never count as one for backups or syncing).
 */
import { sanitiseView } from './project3d';
import type { ViewAngle } from './project3d';

export const VIEW_KEY = 'summit-2027:view';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The saved angle, or null (the default view) when nothing usable is stored. */
export function loadView(storage: StorageLike | null = browserStorage()): ViewAngle | null {
  if (!storage) return null;
  try {
    const text = storage.getItem(VIEW_KEY);
    return text === null ? null : sanitiseView(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Remember an angle; null forgets it. Returns false when it could not be stored. */
export function saveView(view: ViewAngle | null, storage: StorageLike | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    const clean = sanitiseView(view);
    if (clean) storage.setItem(VIEW_KEY, JSON.stringify(clean));
    else storage.removeItem(VIEW_KEY);
    return true;
  } catch {
    return false;
  }
}
