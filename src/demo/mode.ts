/**
 * Demo mode: a separate database filled with sample data, so the user's own data
 * is never touched. The mode lives in the tab (sessionStorage): closing the tab
 * leaves it, and a second tab opened on the app shows the real data.
 */
export const DEMO_DB = "refund-tracker-demo";
const KEY = "refund-tracker-demo";

export function isDemo(): boolean {
  try {
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * The address ?demo opens a fresh demo directly (handy to show the app on a phone).
 * ?demo=0 or ?demo=false do not. Done before the app starts, because the old demo
 * data (from a tab closed without leaving) is deleted first.
 */
export async function consumeDemoParam(): Promise<void> {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("demo")) return;
    const wanted = !["0", "false", "no", "off"].includes((url.searchParams.get("demo") ?? "").toLowerCase());
    url.searchParams.delete("demo");
    window.history.replaceState(null, "", url.pathname + (url.search || "") + url.hash);
    if (!wanted) return;
    sessionStorage.setItem(KEY, "1");
    await deleteDemoData();
  } catch {
    // no sessionStorage: the demo cannot be started this way
  }
}

/** Deletes the demo database (a no-op if there is none). */
export function deleteDemoData(): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DEMO_DB);
    // Blocked means another tab still has the demo open: it is told to close (see openDemo).
    // Do not wait for ever: the delete goes ahead as soon as that connection is closed.
    req.onsuccess = req.onerror = () => resolve();
    req.onblocked = () => setTimeout(resolve, 1500);
    setTimeout(resolve, 4000);
  });
}

/** Starts a fresh demo in this tab. False if the browser does not allow it (no session storage). */
export async function startDemo(): Promise<boolean> {
  try {
    sessionStorage.setItem(KEY, "1");
  } catch {
    return false;
  }
  await deleteDemoData();
  window.location.reload();
  return true;
}

/** Back to the user's own data; the demo data is deleted. */
export async function leaveDemo(): Promise<void> {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
  await deleteDemoData();
  window.location.reload();
}
