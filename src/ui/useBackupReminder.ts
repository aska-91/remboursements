import { useCallback, useMemo, useState } from "preact/hooks";
import type { Doc } from "../domain/types";
import { backupReminder, sanitizeBackupState, type BackupState, type Reminder } from "../domain/reminder";
import { clearBackupState, markBackedUp, readBackupState, snoozeReminder } from "../storage/backupState";

export interface BackupReminder {
  reminder: Reminder | null;
  lastBackupAt: number | null;
  /** A full backup was just exported. */
  backedUp: () => void;
  /** A full backup file holding everything this device had was imported: its export date is covered by a copy the user holds. */
  importedBackup: (exportedAt: number) => void;
  /** "Later". */
  snooze: () => void;
  /** Everything was erased: forget the dates. */
  forget: () => void;
}

export function useBackupReminder(doc: Doc, opts: { autosaveActive: boolean; demo: boolean; today: string }): BackupReminder {
  const [state, setState] = useState<BackupState>(() => readBackupState());
  // Recomputed when the data changes or the day changes (not every second).
  const reminder = useMemo(
    () => backupReminder({ claims: doc.claims, budgets: doc.budgets, recurring: doc.recurring, deleted: doc.deleted, backup: state, autosaveActive: opts.autosaveActive, demo: opts.demo, now: Date.now() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc.claims, doc.budgets, doc.recurring, doc.deleted, state, opts.autosaveActive, opts.demo, opts.today],
  );
  return {
    reminder,
    lastBackupAt: sanitizeBackupState(state, Date.now()).lastBackupAt,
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
