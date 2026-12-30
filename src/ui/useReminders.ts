import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Doc } from "../domain/types";
import { digest, shouldNotify, type ReminderSettings } from "../domain/reminders";
import { clearReminderSettings, readReminderSettings, REMINDERS_KEY, writeReminderSettings } from "../storage/reminderState";
import { askPermission, notificationPermission, showNotification, type Permission } from "./notify";
import { strings } from "./strings";

export interface Reminders {
  /** Switched on and the browser still allows it. */
  enabled: boolean;
  permission: Permission;
  /** Switch on (asks the browser's permission first) or off. Says what the browser answered; "granted" also when switched off. */
  setEnabled: (on: boolean) => Promise<Permission>;
  /** Re-reads what the browser allows (when the menu opens). */
  refresh: () => void;
  /** Everything was erased: forget the choice. */
  forget: () => void;
}

/** Only one window at a time decides whether today's notification is due (where the browser has locks). */
async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  return locks ? locks.request("mes-depenses-notify", fn) : fn();
}

/**
 * A notification at most once a day, when the app is open and visible and the day is new, saying how many things are to do.
 * Never in the demo. Only counts go in the notification, nothing taken from the expenses.
 * The choice is read again from the device before each decision, so that a window left open cannot undo a change made in another.
 */
export function useReminders(doc: Doc, opts: { demo: boolean; today: string }): Reminders {
  const [settings, setSettings] = useState<ReminderSettings>(() => readReminderSettings());
  const [permission, setPermission] = useState<Permission>(() => notificationPermission());
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  const asked = useRef("");

  const refresh = useCallback(() => { setPermission(notificationPermission()); setSettings(readReminderSettings()); }, []);
  useEffect(() => {
    const onVisible = () => { setVisible(document.visibilityState === "visible"); refresh(); };
    const onStorage = (e: StorageEvent) => { if (e.key === REMINDERS_KEY || e.key === null) setSettings(readReminderSettings()); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", onStorage);
    return () => { document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("storage", onStorage); };
  }, [refresh]);

  const active = settings.enabled && permission === "granted" && !opts.demo && visible;
  useEffect(() => {
    if (!active || asked.current === opts.today) return;
    const d = digest(doc.claims, opts.today);
    if (!shouldNotify(readReminderSettings(), d, opts.today)) return;
    asked.current = opts.today; // one attempt per day in this window, whatever happens to the data meanwhile
    void exclusive(async () => {
      const fresh = readReminderSettings(); // another window may have notified, or the choice may have been switched off
      if (!shouldNotify(fresh, d, opts.today)) return;
      const shown = await showNotification(strings.reminders.notifyTitle, strings.reminders.notifyBody(d.overdue, d.soon));
      if (!shown) { asked.current = ""; return; }
      const now = readReminderSettings();
      if (now.enabled) writeReminderSettings({ ...now, lastNotified: opts.today });
    }).then(() => setSettings(readReminderSettings()));
  }, [active, doc.claims, opts.today]);

  return {
    enabled: settings.enabled && permission === "granted" && !opts.demo,
    permission,
    refresh,
    setEnabled: useCallback(async (on: boolean) => {
      if (!on) { setSettings(writeReminderSettings({ enabled: false, lastNotified: "" })); return "granted"; }
      const p = notificationPermission() === "granted" ? "granted" : await askPermission();
      setPermission(p);
      if (p === "granted") { asked.current = ""; setSettings(writeReminderSettings({ enabled: true, lastNotified: "" })); }
      return p;
    }, []),
    forget: useCallback(() => { clearReminderSettings(); setSettings({ enabled: false, lastNotified: "" }); }, []),
  };
}
