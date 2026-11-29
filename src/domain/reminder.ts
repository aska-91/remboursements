/**
 * When to remind the user to export a backup. The data only lives on the device, so
 * a reminder is the safety net: it appears when there is data that was never exported
 * for a while, or changes that are old and not in the last export.
 */
import type { Claim } from "./types";

const DAY = 86_400_000;
/** Never exported: remind once the data is this many days old. */
export const NEVER_AFTER_DAYS = 7;
/** Exported before: remind when changes made since then are this many days old... */
export const OLD_AFTER_DAYS = 14;
/** "Later" hides the reminder for this many days. */
export const SNOOZE_DAYS = 7;

export interface BackupState {
  /** When the user last exported a full backup (not a CSV), or null. */
  lastBackupAt: number | null;
  /** The reminder is hidden until then, or null. */
  snoozeUntil: number | null;
}

export type Reminder =
  | { kind: "never"; days: number }
  | { kind: "old"; days: number };

export interface ReminderInput {
  claims: Claim[];
  backup: BackupState;
  /** The automatic file copy is active and healthy: the data is copied after every change. */
  autosaveActive: boolean;
  demo: boolean;
  now: number;
}

const valid = (t: number) => Number.isFinite(t) && t > 0;

export function backupReminder({ claims, backup, autosaveActive, demo, now }: ReminderInput): Reminder | null {
  if (demo || autosaveActive || claims.length === 0) return null;
  if (backup.snoozeUntil != null && now < backup.snoozeUntil) return null;

  const mods = claims.map((c) => c.mod).filter(valid);
  const latestChange = mods.length ? Math.max(...mods) : 0;

  if (backup.lastBackupAt == null) {
    const stamps = claims.flatMap((c) => [c.mod, ...c.log.map((l) => l.t)]).filter(valid);
    if (!stamps.length) return null;
    const days = Math.floor((now - Math.min(...stamps)) / DAY);
    return days >= NEVER_AFTER_DAYS ? { kind: "never", days } : null;
  }

  const days = Math.floor((now - backup.lastBackupAt) / DAY);
  // Nothing changed since the last export: nothing to lose.
  if (latestChange <= backup.lastBackupAt) return null;
  return days >= OLD_AFTER_DAYS ? { kind: "old", days } : null;
}
