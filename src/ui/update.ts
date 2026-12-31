import { useEffect, useState } from "preact/hooks";
import { formInProgress } from "./dirty";
import { flushSaves } from "./useAppData";

/**
 * New versions of the app. The browser looks for one by itself each time the app is opened, and keeps it waiting: nothing is
 * replaced, and no page is reloaded, until the person says so (or closes every window).
 */
let ready = false;
let waiting: ServiceWorker | null = null;
const listeners = new Set<() => void>();
function found(worker: ServiceWorker | null) {
  ready = true;
  waiting = worker;
  for (const l of listeners) l();
}

/** Called once at start-up. */
export function watchForUpdates(): void {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  // Without a controller this is the very first visit: what gets installed is this version, not a new one.
  let controlled = !!sw.controller;
  sw.addEventListener("controllerchange", () => {
    if (controlled) found(null); // switched from another window: this one is still the old version, reloading is enough
    controlled = true;
  });
  const register = () =>
    void sw.register("./sw.js", { scope: "./" }).then((reg) => {
      const seen = (w: ServiceWorker | null) => { if (w && sw.controller) found(w); };
      seen(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const w = reg.installing;
        w?.addEventListener("statechange", () => { if (w.state === "installed") seen(w); });
      });
    }, () => undefined); // no service worker here (a private window…): the app works, but not offline
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register);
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
  if (!waiting || waiting.state === "activated") return go();
  navigator.serviceWorker.addEventListener("controllerchange", go, { once: true });
  setTimeout(go, 3000); // the switch did not happen: reload all the same
  waiting.postMessage({ type: "SKIP_WAITING" });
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
