/**
 * When to remind the user to export a backup. The data only lives on the device, so
 * a reminder is the safety net: it appears when there is data that was never exported
 * for a while, or changes that are old and not in the last export.
 */
import type { Claim } from "./types";

const DAY = 86_400_000;
/** Never exported: remind once the data is this many days old. */
export const NEVER_AFTER_DAYS = 7;
/**
 * Exported before: remind when the last backup is this many days old AND something changed
 * since (a change today on a two-week-old backup already counts: that is the data at risk).
 */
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
  /** Budgets: creating or editing one is a change too. */
  budgets?: { mod: number }[];
  /** Recurring expenses: creating or editing one is a change too. */
  recurring?: { mod: number }[];
  /** Permanently deleted expenses (id → time): a deletion is a change too. */
  deleted?: Record<string, number>;
  backup: BackupState;
  /** The automatic file copy is active and healthy: the data is copied after every change. */
  autosaveActive: boolean;
  demo: boolean;
  now: number;
}

const valid = (t: number) => Number.isFinite(t) && t > 0;

/** A date from the future (a wrong clock when it was saved) is not a date to rely on. */
export function sanitizeBackupState(b: BackupState, now: number): BackupState {
  return {
    lastBackupAt: b.lastBackupAt != null && b.lastBackupAt <= now ? b.lastBackupAt : null,
    snoozeUntil: b.snoozeUntil != null && b.snoozeUntil <= now + SNOOZE_DAYS * DAY ? b.snoozeUntil : null,
  };
}

export function backupReminder({ claims, budgets = [], recurring = [], deleted = {}, backup: stored, autosaveActive, demo, now }: ReminderInput): Reminder | null {
  if (demo || autosaveActive || claims.length === 0) return null;
  const backup = sanitizeBackupState(stored, now);
  if (backup.snoozeUntil != null && now < backup.snoozeUntil) return null;

  // Plain loops: spreading a very long list into Math.min / Math.max can overflow the stack.
  let latestChange = 0;
  let oldest = Infinity;
  const seeOldest = (t: number) => { if (valid(t) && t < oldest) oldest = t; };
  for (const c of claims) {
    if (valid(c.mod) && c.mod > latestChange) latestChange = c.mod;
    // An expense created automatically keeps its occurrence date as `mod`; its journal says when it really appeared.
    const lastLog = c.log[c.log.length - 1]?.t ?? 0;
    if (valid(lastLog) && lastLog > latestChange) latestChange = lastLog;
    // An expense created automatically carries its occurrence date as `mod`; only its journal says when it appeared.
    if (!(c.id ?? "").startsWith("rec:")) seeOldest(c.mod);
    for (const l of c.log) seeOldest(l.t);
  }
  for (const x of [...budgets, ...recurring]) if (valid(x.mod) && x.mod > latestChange) latestChange = x.mod;
  for (const t of Object.values(deleted)) if (valid(t) && t > latestChange) latestChange = t;

  if (backup.lastBackupAt == null) {
    if (oldest === Infinity) return null;
    const days = Math.floor((now - oldest) / DAY);
    return days >= NEVER_AFTER_DAYS ? { kind: "never", days } : null;
  }

  // Nothing changed since the last export: nothing to lose.
  if (latestChange <= backup.lastBackupAt) return null;
  const days = Math.floor((now - backup.lastBackupAt) / DAY);
  return days >= OLD_AFTER_DAYS ? { kind: "old", days } : null;
}
