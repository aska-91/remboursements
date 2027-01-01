import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Claim, Doc, Timestamp, Ymd } from "../domain/types";
import { lastChange } from "../domain/recurring";
import { today as computeToday } from "../domain/dates";
import { clockProblem, mayBeRight, trustClock, type ClockProblem } from "../domain/clock";
import type { FileStore, Storage } from "../storage/Storage";
import { OpenDoc } from "../storage/openDoc";
import type { OpenedStorage } from "../storage/startup";
import { addingFiles, addingStopped } from "./dirty";

export interface AppData {
  doc: Doc;
  today: Ymd;
  persistent: boolean;
  migrated: number;
  saveError: boolean;
  /** The clock of this device is clearly wrong: nothing is recorded until it is put right. */
  clock: ClockProblem | null;
  /** The same, checked again this very moment; `today` and the data follow a clock that was just put right. */
  clockWrong: () => boolean;
  /** The same without touching anything, to be called while drawing. */
  clockWrongNow: () => boolean;
  /** The clock found wrong could be right after all: the app was only left alone for years. */
  canTrustClock: boolean;
  /** The person says that it is right: recorded changes are accepted again, until the app is closed. */
  trustClock: () => void;
  /**
   * Applies an action to one expense. `now` is always later than the expense's last change. False when nothing was
   * recorded because of the clock (already said on screen).
   */
  updateClaim: (id: string, action: (c: Claim, now: Timestamp) => Claim) => boolean;
  /**
   * The data and the date of this very moment, to be written in a file. What is on the screen may be older than a correction
   * of the clock; times that this correction showed to be impossible are first put right on the device, as in the file.
   */
  atThisMoment: () => { doc: Doc; today: Ymd };
  /** The data at this moment, only to read it. */
  peek: () => Doc;
  /** The content of the attached files. */
  files: FileStore;
  /** Deletes every expense on this device, then reloads the app. `last` is called in between, only if everything was deleted. */
  erase: (last: () => void) => Promise<void>;
  /** Applies a change to the whole data set (add, delete, import). False as for `updateClaim`. */
  updateDoc: (change: (d: Doc, now: Timestamp) => Doc) => boolean;
}

/**
 * Number of saves not yet written to the device. While it is above 0, closing or
 * reloading the page asks for confirmation, so the last change is not lost, and
 * <html data-saving> is set (the browser tests wait for it to clear).
 */
let savesInProgress = 0;
function markSaving() {
  if (savesInProgress > 0) document.documentElement.dataset.saving = "";
  else delete document.documentElement.dataset.saving;
}
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    // Files being attached count too, unless the app locks and has waited long enough: nothing of the expenses is at stake.
    if (savesInProgress > 0 || (addingFiles() && !addingStopped())) e.preventDefault();
  });
}

/** Resolves once every change has been written to the device (gives up after `maxMs`). */
export async function flushSaves(maxMs = 3000): Promise<void> {
  const until = Date.now() + maxMs;
  while (savesInProgress > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 40));
}

/** Counts a write to the device as one of them until it is over, whether it succeeds or not. */
export async function whileSaving<T>(work: Promise<T>): Promise<T> {
  savesInProgress++;
  markSaving();
  try {
    return await work;
  } finally {
    savesInProgress--;
    markSaving();
  }
}

/** `onRefused`: something could not be recorded because the clock is wrong. */
export function useAppData(opened: OpenedStorage, onRefused: () => void): AppData {
  const storage: Storage = opened.storage;
  const [doc, setDoc] = useState<Doc>(opened.doc);
  const [saveError, setSaveError] = useState(false);
  const [open] = useState(() => new OpenDoc(opened.doc, storage, setDoc));
  const problemNow = () => clockProblem(Date.now(), lastChange(open.shown.claims));
  const [clock, setClock] = useState<ClockProblem | null>(problemNow);
  const [today, setToday] = useState(computeToday());
  // Date, clock and data together: a clock found right with the date it gave before would create years of recurring expenses.
  const clockWrong = useCallback(() => {
    const problem = problemNow();
    setClock(problem);
    setToday(computeToday());
    setDoc(open.shown);
    return !!problem;
  }, []);
  const clockWrongNow = useCallback(() => !!problemNow(), []);
  const trust = useCallback(() => { trustClock(Date.now()); clockWrong(); }, []);
  // Checked again every minute, and when the app comes back to the foreground.
  useEffect(() => {
    const timer = setInterval(clockWrong, 60_000);
    document.addEventListener("visibilitychange", clockWrong);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", clockWrong);
    };
  }, []);
  const refused = useRef(onRefused);
  refused.current = onRefused;
  const refuse = () => { refused.current(); return false; };

  const persist = useCallback(
    (change: (d: Doc, now: Timestamp) => Doc) => {
      whileSaving(open.change(change)).then(
        (stored) => {
          setSaveError(false);
          opened.mirror?.schedule(stored);
        },
        () => setSaveError(true),
      );
    },
    [open, opened.mirror],
  );

  const updateClaim = useCallback<AppData["updateClaim"]>(
    (id, action) => {
      if (clockWrong()) return refuse();
      if (!open.shown.claims.some((x) => x.id === id)) return true;
      persist((cur, now) => ({ ...cur, claims: cur.claims.map((c) => (c.id === id ? action(c, Math.max(now, c.mod + 1)) : c)) }));
      return true;
    },
    [persist],
  );

  const updateDoc = useCallback<AppData["updateDoc"]>(
    (change) => {
      if (clockWrong()) return refuse();
      // The time of now, not one after the latest change of all: a single expense dated in the future would send every later one there.
      persist(change);
      return true;
    },
    [persist],
  );

  // Another window saved: read again.
  useEffect(
    () =>
      storage.onExternalChange((kind) => {
        // Everything was erased in another window: reload, so that this window does not save its copy back.
        if (kind === "erased") return window.location.reload();
        void open.refresh();
      }),
    [storage],
  );

  // The linked file held changes made on another computer: they are already stored, show them.
  useEffect(
    () =>
      opened.mirror?.onAbsorbed(() => void open.refresh()),
    [opened.mirror],
  );

  const atThisMoment = useCallback(() => {
    if (!clockWrong() && open.unsettled) persist((d) => d);
    return { doc: open.shown, today: computeToday() };
  }, [persist]);

  const peek = useCallback(() => open.shown, [open]);

  const erase = useCallback(async (last: () => void) => {
    await storage.erase();
    last();
    window.location.reload();
  }, [storage]);

  return { doc, today, clock, clockWrong, clockWrongNow, canTrustClock: clock === "future" && mayBeRight(Date.now()), trustClock: trust, erase, persistent: opened.persistent, migrated: opened.migrated, saveError, updateClaim, updateDoc, atThisMoment, peek, files: storage.files };
}
