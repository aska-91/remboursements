import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Claim, Doc, Timestamp, Ymd } from "../domain/types";
import { holdsAll } from "../domain/data";
import { OpenDoc } from "../domain/openDoc";
import { lastChange } from "../domain/recurring";
import { today as computeToday } from "../domain/dates";
import { clockProblem, mayBeRight, trustClock, type ClockProblem } from "../domain/clock";
import type { Storage } from "../storage/Storage";
import type { OpenedStorage } from "../storage/startup";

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
    if (savesInProgress > 0) e.preventDefault();
  });
}

/** Resolves once every change has been written to the device (gives up after `maxMs`). */
export async function flushSaves(maxMs = 3000): Promise<void> {
  const until = Date.now() + maxMs;
  while (savesInProgress > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 40));
}

/** `onRefused`: something could not be recorded because the clock is wrong. */
export function useAppData(opened: OpenedStorage, onRefused: () => void): AppData {
  const storage: Storage = opened.storage;
  const [doc, setDoc] = useState<Doc>(opened.doc);
  const [saveError, setSaveError] = useState(false);
  const [open] = useState(() => new OpenDoc(opened.doc));
  const problemNow = () => clockProblem(Date.now(), lastChange(open.current.claims));
  const [clock, setClock] = useState<ClockProblem | null>(problemNow);
  const [today, setToday] = useState(computeToday());
  // Date, clock and data together: a clock found right with the date it gave before would create years of recurring expenses.
  const clockWrong = useCallback(() => {
    const problem = problemNow();
    setClock(problem);
    setToday(computeToday());
    setDoc(open.current);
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
    (next: Doc) => {
      open.set(next);
      setDoc(next);
      savesInProgress++;
      markSaving();
      storage.save(next).finally(() => {
        savesInProgress--;
        markSaving();
      }).then(
        // Merge rather than replace, so a change made while saving is not lost.
        (stored) => {
          setSaveError(false);
          opened.mirror?.schedule(stored);
          setDoc(open.merge(stored));
        },
        () => setSaveError(true),
      );
    },
    [storage, opened.mirror],
  );

  const updateClaim = useCallback<AppData["updateClaim"]>(
    (id, action) => {
      if (clockWrong()) return refuse();
      const cur = open.current;
      const c = cur.claims.find((x) => x.id === id);
      if (!c) return true;
      const now = Math.max(Date.now(), c.mod + 1);
      const changed = action(c, now);
      persist({ ...cur, claims: cur.claims.map((x) => (x.id === id ? changed : x)) });
      return true;
    },
    [persist],
  );

  const updateDoc = useCallback<AppData["updateDoc"]>(
    (change) => {
      if (clockWrong()) return refuse();
      // The time of now, not one after the latest change of all: a single expense dated in the future would send every later one there.
      persist(change(open.current, Date.now()));
      return true;
    },
    [persist],
  );

  // Another window saved: reload and merge.
  useEffect(
    () =>
      storage.onExternalChange((kind) => {
        // Everything was erased in another window: reload, so that this window does not save its copy back.
        if (kind === "erased") return window.location.reload();
        void storage.load().then((stored) => {
          setDoc(open.merge(stored));
        });
      }),
    [storage],
  );

  // The linked file held changes made on another computer: they are already stored, show them.
  useEffect(
    () =>
      opened.mirror?.onAbsorbed((stored) => {
        if (holdsAll(open.current, stored)) return; // the usual case: the file is the one written here
        setDoc(open.merge(stored));
      }),
    [opened.mirror],
  );

  const erase = useCallback(async (last: () => void) => {
    await storage.erase();
    last();
    window.location.reload();
  }, [storage]);

  return { doc, today, clock, clockWrong, clockWrongNow, canTrustClock: clock === "future" && mayBeRight(Date.now()), trustClock: trust, erase, persistent: opened.persistent, migrated: opened.migrated, saveError, updateClaim, updateDoc };
}
