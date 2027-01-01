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
  /** When the user last exported a full backup that holds the attached files. Absent: never. */
  filesAt?: number;
}

export type Reminder =
  | { kind: "never"; days: number }
  | { kind: "old"; days: number }
  /** The expenses are safe (or soon will be), but not `count` attached files. */
  | { kind: "files"; days: number; count: number };

export interface ReminderInput {
  claims: Claim[];
  /** Budgets: creating or editing one is a change too. */
  budgets?: { mod: number }[];
  /** Recurring expenses: creating or editing one is a change too. */
  recurring?: { mod: number }[];
  /** Permanently deleted expenses (id → time): a deletion is a change too. */
  deleted?: Record<string, number>;
  /** The attached files whose content is on this device. */
  files?: { addedAt: number }[];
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
    ...(b.filesAt != null && b.filesAt <= now ? { filesAt: b.filesAt } : {}),
  };
}

/** The files added since the last backup that held them. Neither the automatic copy nor a backup without files protects them. */
export function unsavedFiles<T extends { addedAt: number }>(files: readonly T[], backup: BackupState): T[] {
  return files.filter((f) => backup.filesAt == null || f.addedAt > backup.filesAt);
}

/** Same delays as for the expenses: a week when they were never in a backup, two weeks after the last one that held files. */
function filesReminder(files: readonly { addedAt: number }[], backup: BackupState, now: number): Reminder | null {
  const unsaved = unsavedFiles(files, backup);
  let oldest = Infinity;
  for (const f of unsaved) if (valid(f.addedAt) && f.addedAt < oldest) oldest = f.addedAt;
  if (oldest === Infinity) return null;
  const days = Math.floor((now - oldest) / DAY);
  const due = backup.filesAt == null ? days >= NEVER_AFTER_DAYS : Math.floor((now - backup.filesAt) / DAY) >= OLD_AFTER_DAYS;
  return due ? { kind: "files", days, count: unsaved.length } : null;
}

export function backupReminder(input: ReminderInput): Reminder | null {
  if (input.demo || input.claims.length === 0) return null;
  const backup = sanitizeBackupState(input.backup, input.now);
  if (backup.snoozeUntil != null && input.now < backup.snoozeUntil) return null;
  return (input.autosaveActive ? null : dataReminder(input, backup)) ?? filesReminder(input.files ?? [], backup, input.now);
}

function dataReminder({ claims, budgets = [], recurring = [], deleted = {}, now }: ReminderInput, backup: BackupState): Reminder | null {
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
