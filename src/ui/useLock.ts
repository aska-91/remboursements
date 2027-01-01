import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { readLock, shouldLock, type LockConfig } from "../lock/lock";
import type { OpenedStorage } from "../storage/startup";
import { addingFiles, formInProgress, resumeAdding, stopAdding } from "./dirty";
import { flushSaves } from "./useAppData";

export interface LockState {
  /** The lock saved on this device, or null when the app is not protected. */
  config: LockConfig | null;
  /** Re-reads the lock after it was set, changed or removed. */
  refresh(): void;
  /** Writes pending changes, then reloads: the app starts again behind its code, with nothing of the data in memory. */
  lockNow(): Promise<void>;
}

/** How long the app stays open, once it should lock, for files being attached. The others are not added, and it is said after the reload. */
export const ADDING_MS = 15_000;

/**
 * Locking = reload. After a reload the app is locked again and nothing of the data is loaded
 * until the right code is typed, so there is no half-hidden state to get wrong.
 */
export function useLock(opened: OpenedStorage): LockState {
  const [config, setConfig] = useState<LockConfig | null>(() => (opened.demo ? null : readLock()));
  const locking = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const reread = useCallback(() => setConfig(opened.demo ? null : readLock()), [opened.demo]);
  // The code was set, changed or removed here: tell the other windows.
  const refresh = useCallback(() => { reread(); channel.current?.postMessage("changed"); }, [reread]);

  const lockNow = useCallback(async () => {
    if (locking.current) return;
    locking.current = true;
    // Both give up after a few seconds: a drive that does not answer must not keep the data on screen.
    const added = async (ms: number) => {
      const until = Date.now() + ms;
      while (addingFiles() && Date.now() < until) await new Promise((r) => setTimeout(r, 40));
    };
    await added(ADDING_MS);
    stopAdding();
    await added(3000); // the one being added now can still end
    await flushSaves();
    try {
      await opened.mirror?.flush();
    } catch {
      // the copy to the file catches up at the next start
    }
    window.location.reload();
    // If the reload was refused ("leave the page?" answered Stay), allow another try.
    setTimeout(() => { locking.current = false; resumeAdding(); }, 3000);
  }, [opened.mirror]);

  // Other windows: locking one locks them all; a change of the code is picked up everywhere.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined" || opened.demo) return;
    const ch = new BroadcastChannel("refund-tracker-lock");
    channel.current = ch;
    ch.onmessage = (e) => { if (e.data === "lock") void lockNow(); else if (e.data === "changed") reread(); };
    return () => { ch.close(); channel.current = null; };
  }, [opened.demo, lockNow, reread]);
  const lockAll = useCallback(async () => {
    channel.current?.postMessage("lock");
    await lockNow();
  }, [lockNow]);

  // Lock by itself after a while without use, or after the app stayed in the background.
  useEffect(() => {
    if (!config || config.autoLockMinutes <= 0) return;
    let lastActivity = Date.now();
    let hiddenAt: number | null = document.hidden ? Date.now() : null;
    const check = () => {
      // Only a window with something typed gets more time; any other one (the guide, a confirmation…) locks as usual.
      if (shouldLock({ now: Date.now(), lastActivity, hiddenAt, autoLockMinutes: config.autoLockMinutes, unsaved: formInProgress() })) void lockNow();
    };
    const active = () => { lastActivity = Date.now(); };
    const visibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else {
        check();
        hiddenAt = null;
      }
    };
    const events = ["pointerdown", "keydown", "touchstart", "wheel"] as const;
    for (const e of events) window.addEventListener(e, active, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    const timer = setInterval(check, 5_000);
    return () => {
      for (const e of events) window.removeEventListener(e, active);
      document.removeEventListener("visibilitychange", visibility);
      clearInterval(timer);
    };
  }, [config, lockNow]);

  return { config, refresh, lockNow: lockAll };
}
