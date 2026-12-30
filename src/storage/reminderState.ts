import type { ReminderSettings } from "../domain/reminders";

/** Reminder choices of this device (localStorage: they say nothing about the expenses themselves). */
export const REMINDERS_KEY = "refund-tracker-reminders";
const KEY = REMINDERS_KEY;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStore(): Store | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export const OFF: ReminderSettings = { enabled: false, lastNotified: "" };

export function readReminderSettings(store: Store | undefined = browserStore()): ReminderSettings {
  try {
    const raw = JSON.parse(store?.getItem(KEY) ?? "null") as Record<string, unknown> | null;
    const day = typeof raw?.lastNotified === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastNotified) ? raw.lastNotified : "";
    return { enabled: raw?.enabled === true, lastNotified: day };
  } catch {
    return OFF;
  }
}

export function writeReminderSettings(s: ReminderSettings, store: Store | undefined = browserStore()): ReminderSettings {
  try {
    store?.setItem(KEY, JSON.stringify(s));
  } catch {
    // not saved: the choice is only forgotten at the next start
  }
  return s;
}

/** Everything was erased: forget the choice too. */
export function clearReminderSettings(store: Store | undefined = browserStore()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}
