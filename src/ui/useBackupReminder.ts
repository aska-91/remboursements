import { useCallback, useMemo, useState } from "preact/hooks";
import type { Doc } from "../domain/types";
import { backupReminder, type BackupState, type Reminder } from "../domain/reminder";
import { clearBackupState, markBackedUp, readBackupState, snoozeReminder } from "../storage/backupState";

export interface BackupReminder {
  reminder: Reminder | null;
  lastBackupAt: number | null;
  /** A full backup was just exported. */
  backedUp: () => void;
  /** "Later". */
  snooze: () => void;
  /** Everything was erased: forget the dates. */
  forget: () => void;
}

export function useBackupReminder(doc: Doc, opts: { autosaveActive: boolean; demo: boolean; today: string }): BackupReminder {
  const [state, setState] = useState<BackupState>(() => readBackupState());
  // Recomputed when the data changes or the day changes (not every second).
  const reminder = useMemo(
    () => backupReminder({ claims: doc.claims, backup: state, autosaveActive: opts.autosaveActive, demo: opts.demo, now: Date.now() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc.claims, state, opts.autosaveActive, opts.demo, opts.today],
  );
  return {
    reminder,
    lastBackupAt: state.lastBackupAt,
    // An export made in the demo says nothing about the user's own data.
    backedUp: useCallback(() => { if (!opts.demo) setState(markBackedUp(Date.now())); }, [opts.demo]),
    snooze: useCallback(() => setState(snoozeReminder(Date.now())), []),
    forget: useCallback(() => { clearBackupState(); setState({ lastBackupAt: null, snoozeUntil: null }); }, []),
  };
}
