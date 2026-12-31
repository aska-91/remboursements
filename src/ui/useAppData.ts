import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Claim, Doc, Timestamp, Ymd } from "../domain/types";
import { holdsAll, mergeDocs } from "../domain/data";
import { today as computeToday } from "../domain/dates";
import type { Storage } from "../storage/Storage";
import type { OpenedStorage } from "../storage/startup";

export interface AppData {
  doc: Doc;
  today: Ymd;
  persistent: boolean;
  migrated: number;
  saveError: boolean;
  /** Applies an action to one expense. `now` is always later than the expense's last change. */
  updateClaim: (id: string, action: (c: Claim, now: Timestamp) => Claim) => void;
  /** Deletes every expense on this device, then reloads the app. */
  erase: () => Promise<void>;
  /** Applies a change to the whole data set (add, delete, import). */
  updateDoc: (change: (d: Doc, now: Timestamp) => Doc) => void;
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

/** Keeps the date current: re-checked every minute and when the app comes back to the foreground. */
function useToday(): Ymd {
  const [t, setT] = useState(computeToday());
  useEffect(() => {
    const check = () => setT(computeToday());
    const timer = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return t;
}

export function useAppData(opened: OpenedStorage): AppData {
  const storage: Storage = opened.storage;
  const [doc, setDoc] = useState<Doc>(opened.doc);
  const [saveError, setSaveError] = useState(false);
  const docRef = useRef(doc);
  docRef.current = doc;
  const today = useToday();

  const persist = useCallback(
    (next: Doc) => {
      docRef.current = next;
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
          const merged = mergeDocs(docRef.current, stored);
          docRef.current = merged;
          setDoc(merged);
        },
        () => setSaveError(true),
      );
    },
    [storage, opened.mirror],
  );

  const updateClaim = useCallback<AppData["updateClaim"]>(
    (id, action) => {
      const cur = docRef.current;
      const c = cur.claims.find((x) => x.id === id);
      if (!c) return;
      const now = Math.max(Date.now(), c.mod + 1);
      const changed = action(c, now);
      persist({ ...cur, claims: cur.claims.map((x) => (x.id === id ? changed : x)) });
    },
    [persist],
  );

  const updateDoc = useCallback<AppData["updateDoc"]>(
    (change) => {
      const cur = docRef.current;
      const latest = cur.claims.reduce((t, c) => Math.max(t, c.mod), 0);
      persist(change(cur, Math.max(Date.now(), latest + 1)));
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
          const merged = mergeDocs(docRef.current, stored);
          docRef.current = merged;
          setDoc(merged);
        });
      }),
    [storage],
  );

  // The linked file held changes made on another computer: they are already stored, show them.
  useEffect(
    () =>
      opened.mirror?.onAbsorbed((stored) => {
        if (holdsAll(docRef.current, stored)) return; // the usual case: the file is the one written here
        const merged = mergeDocs(docRef.current, stored);
        docRef.current = merged;
        setDoc(merged);
      }),
    [opened.mirror],
  );

  const erase = useCallback(async () => {
    await storage.erase();
    window.location.reload();
  }, [storage]);

  return { doc, today, erase, persistent: opened.persistent, migrated: opened.migrated, saveError, updateClaim, updateDoc };
}
