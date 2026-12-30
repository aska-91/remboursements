import { useCallback, useEffect, useState } from "preact/hooks";
import type { Doc } from "../domain/types";
import { digest, shouldNotify, type ReminderSettings } from "../domain/reminders";
import { clearReminderSettings, readReminderSettings, writeReminderSettings } from "../storage/reminderState";
import { askPermission, notificationPermission, showNotification, type Permission } from "./notify";
import { strings } from "./strings";

export interface Reminders {
  enabled: boolean;
  permission: Permission;
  /** Switch on (asks the browser's permission first) or off. Returns false when the browser refused. */
  setEnabled: (on: boolean) => Promise<boolean>;
  /** Everything was erased: forget the choice. */
  forget: () => void;
}

/**
 * A notification at most once a day, when the app is opened or the day changes, saying how many things are to do.
 * Never in the demo. Only the counts are put in the notification, nothing taken from the expenses.
 */
export function useReminders(doc: Doc, opts: { demo: boolean; today: string }): Reminders {
  const [settings, setSettings] = useState<ReminderSettings>(() => readReminderSettings());
  const [permission, setPermission] = useState<Permission>(() => notificationPermission());

  useEffect(() => {
    if (opts.demo || !settings.enabled) return;
    const d = digest(doc.claims, opts.today);
    if (!shouldNotify(settings, d, opts.today)) return;
    let cancelled = false;
    void showNotification(strings.reminders.notifyTitle, strings.reminders.notifyBody(d.overdue, d.soon)).then((shown) => {
      if (shown && !cancelled) setSettings(writeReminderSettings({ ...settings, lastNotified: opts.today }));
    });
    return () => { cancelled = true; };
    // Only when the day changes, the data change or the choice changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.claims, opts.today, opts.demo, settings.enabled]);

  return {
    enabled: settings.enabled && !opts.demo,
    permission,
    setEnabled: useCallback(async (on: boolean) => {
      if (!on) { setSettings(writeReminderSettings({ enabled: false, lastNotified: "" })); return true; }
      const p = notificationPermission() === "granted" ? "granted" : await askPermission();
      setPermission(p);
      if (p !== "granted") return false;
      setSettings(writeReminderSettings({ enabled: true, lastNotified: "" }));
      return true;
    }, []),
    forget: useCallback(() => { clearReminderSettings(); setSettings({ enabled: false, lastNotified: "" }); }, []),
  };
}
