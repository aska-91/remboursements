import { useEffect, useState } from "preact/hooks";
import { formInProgress } from "./dirty";
import { flushSaves } from "./useAppData";

/**
 * New versions of the app. The browser is asked to look for one each time the app is opened, when it comes back to the
 * foreground and every hour (only the files of the app itself are read). What it finds is kept waiting: nothing is replaced,
 * and no page is reloaded, until the person says so (or closes every window).
 */
let ready = false;
let registration: ServiceWorkerRegistration | null = null;
let lastCheck = -Infinity;
const listeners = new Set<() => void>();
function found() {
  ready = true;
  for (const l of listeners) l();
}
/** The new version that waits. Without an active one, what is being installed is this version, on the very first visit. */
const waiting = () => (registration?.active ? registration.waiting : null);

const EVERY = 60 * 60_000;
/** Coming back to the app several times in a row is not a reason to ask each time. */
const AT_MOST = 60_000;

/** Asks the browser to look now. Rejects when it cannot (no connection…). */
async function look(): Promise<void> {
  lastCheck = performance.now();
  await registration?.update();
}
const lookQuietly = () => { if (navigator.onLine) look().catch(() => undefined); };

function follow(worker: ServiceWorker | null) {
  worker?.addEventListener("statechange", () => { if (worker.state === "installed" && waiting()) found(); });
}

/** Called once at start-up. */
export function watchForUpdates(): void {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  // Without a controller this is the very first visit: what gets installed is this version, not a new one.
  let controlled = !!sw.controller;
  sw.addEventListener("controllerchange", () => {
    if (controlled) found(); // switched from another window: this one is still the old version, reloading is enough
    controlled = true;
  });
  const register = () =>
    void sw.register("./sw.js", { scope: "./", updateViaCache: "none" }).then((reg) => {
      registration = reg;
      if (waiting()) found();
      follow(reg.installing); // found by the browser before this script could listen
      reg.addEventListener("updatefound", () => follow(reg.installing));
      lookQuietly();
      setInterval(lookQuietly, EVERY);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden && performance.now() - lastCheck > AT_MOST) lookQuietly();
      });
    }, () => undefined); // no service worker here (a private window…): the app works, but not offline
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register);
}

/** "new": a version is waiting; "current": there is none; "failed": no answer; "none": nothing is kept by this browser, each opening reads the latest. */
export type CheckResult = "new" | "current" | "failed" | "none";

/** A server that accepts the question and never answers: the browser itself would wait for minutes. */
const ANSWER_WITHIN = 10_000;

/** Looks for a new version at the request of the person, and waits until it is there; asked once, never again by itself. */
export async function checkForUpdate(): Promise<CheckResult> {
  if (!registration) return "none";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("no answer")), ANSWER_WITHIN); });
  try {
    await Promise.race([look(), tooLate]); // an answer that comes later is still taken: "updatefound" says so
  } catch {
    if (!waiting()) return "failed";
  } finally {
    clearTimeout(timer);
  }
  const worker = registration.installing;
  if (worker) {
    const done = await new Promise<boolean>((r) => {
      worker.addEventListener("statechange", () => r(worker.state !== "redundant"));
      setTimeout(() => r(false), 30_000);
    });
    if (!done) return "failed"; // its files could not all be read
  }
  if (waiting()) found();
  return ready ? "new" : "current";
}

/**
 * Switches to the new version and reloads. Only ever from a press on the button, and never over something being typed,
 * unless the person has just accepted to lose it (`force`).
 */
async function reload(force = false): Promise<void> {
  const typing = () => !force && formInProgress();
  if (typing()) return;
  await flushSaves();
  // Checked again: something may have been typed while waiting. The button is still there for later.
  const go = () => { if (!typing()) window.location.reload(); };
  const next = waiting(); // the latest one: another may have come since the message appeared
  if (!next) return go();
  navigator.serviceWorker.addEventListener("controllerchange", go, { once: true });
  setTimeout(go, 3000); // the switch did not happen: reload all the same
  next.postMessage({ type: "SKIP_WAITING" });
}

/** The function that reloads into the new version, or null while there is none. */
export function useUpdate(): ((force?: boolean) => Promise<void>) | null {
  const [now, setNow] = useState(ready);
  useEffect(() => {
    const l = () => setNow(true);
    listeners.add(l);
    if (ready) l();
    return () => { listeners.delete(l); };
  }, []);
  return now ? reload : null;
}
