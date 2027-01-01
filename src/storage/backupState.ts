import type { BackupState } from "../domain/reminder";
import { SNOOZE_DAYS } from "../domain/reminder";

/** Where the backup reminder keeps its dates (localStorage; losing them only means an earlier reminder). */
const KEY = "refund-tracker-backup";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStore(): Store | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

export function readBackupState(store: Store | undefined = browserStore()): BackupState {
  try {
    const raw = JSON.parse(store?.getItem(KEY) ?? "null") as Record<string, unknown> | null;
    return { lastBackupAt: num(raw?.lastBackupAt), snoozeUntil: num(raw?.snoozeUntil), ...(num(raw?.filesAt) ? { filesAt: num(raw?.filesAt)! } : {}) };
  } catch {
    return { lastBackupAt: null, snoozeUntil: null };
  }
}

function write(state: BackupState, store: Store | undefined) {
  try {
    store?.setItem(KEY, JSON.stringify(state));
  } catch {
    // not saved: the reminder simply comes back sooner
  }
}

/** A full backup was just exported, without the attached files: when they were last exported stays as it is. */
export function markBackedUp(now: number, store: Store | undefined = browserStore()): BackupState {
  const { filesAt } = readBackupState(store);
  const state = { lastBackupAt: now, snoozeUntil: null, ...(filesAt ? { filesAt } : {}) };
  write(state, store);
  return state;
}

/** Every attached file of this device, as of `at`, is in a backup. */
export function markFilesBackedUp(at: number, store: Store | undefined = browserStore()): BackupState {
  const old = readBackupState(store);
  const state = { ...old, filesAt: Math.max(at, old.filesAt ?? 0) };
  write(state, store);
  return state;
}

/** "Later": hide the reminder for a few days. */
export function snoozeReminder(now: number, store: Store | undefined = browserStore()): BackupState {
  const state = { ...readBackupState(store), snoozeUntil: now + SNOOZE_DAYS * 86_400_000 };
  write(state, store);
  return state;
}

/** Everything was erased: forget the dates too. */
export function clearBackupState(store: Store | undefined = browserStore()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}
