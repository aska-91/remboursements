import { useCallback, useMemo, useState } from "preact/hooks";
import type { Attachment, Doc } from "../domain/types";
import { backupReminder, sanitizeBackupState, unsavedFiles, type BackupState, type Reminder } from "../domain/reminder";
import { clearBackupState, markBackedUp, markFilesBackedUp, readBackupState, snoozeReminder } from "../storage/backupState";

export interface BackupReminder {
  reminder: Reminder | null;
  lastBackupAt: number | null;
  /** Attached files of this device that are in no backup, and when a backup last held files. */
  unsavedFiles: number;
  filesAt: number | null;
  /** Every file of this device, as of `at`, is in a backup the user holds. */
  filesBackedUp: (at: number) => void;
  /** A full backup was just exported. */
  backedUp: () => void;
  /** A full backup file holding everything this device had was imported: its export date is covered by a copy the user holds. */
  importedBackup: (exportedAt: number) => void;
  /** "Later". */
  snooze: () => void;
  /** Everything was erased: forget the dates. */
  forget: () => void;
}

export function useBackupReminder(doc: Doc, files: readonly Attachment[], opts: { autosaveActive: boolean; demo: boolean; today: string }): BackupReminder {
  const [state, setState] = useState<BackupState>(() => readBackupState());
  // Recomputed when the data changes or the day changes (not every second).
  const known = sanitizeBackupState(state, Date.now());
  const reminder = useMemo(
    () => backupReminder({ files: [...files], claims: doc.claims, budgets: doc.budgets, recurring: doc.recurring, deleted: doc.deleted, backup: state, autosaveActive: opts.autosaveActive, demo: opts.demo, now: Date.now() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [files, doc.claims, doc.budgets, doc.recurring, doc.deleted, state, opts.autosaveActive, opts.demo, opts.today],
  );
  return {
    reminder,
    lastBackupAt: known.lastBackupAt,
    unsavedFiles: opts.demo ? 0 : unsavedFiles(files, known).length,
    filesAt: known.filesAt ?? null,
    filesBackedUp: useCallback((at: number) => { if (!opts.demo && at <= Date.now()) setState(markFilesBackedUp(at)); }, [opts.demo]),
    // An export made in the demo says nothing about the user's own data.
    backedUp: useCallback(() => { if (!opts.demo) setState(markBackedUp(Date.now())); }, [opts.demo]),
    // Restoring a backup on a new device must not look "never backed up": the file is a copy.
    // Only up to the file's export date: anything changed after it is still not backed up.
    importedBackup: useCallback((exportedAt: number) => {
      if (opts.demo || !(exportedAt <= Date.now())) return;
      setState((s) => markBackedUp(Math.max(exportedAt, sanitizeBackupState(s, Date.now()).lastBackupAt ?? 0)));
    }, [opts.demo]),
    snooze: useCallback(() => setState(snoozeReminder(Date.now())), []),
    forget: useCallback(() => { clearBackupState(); setState({ lastBackupAt: null, snoozeUntil: null }); }, []),
  };
}
