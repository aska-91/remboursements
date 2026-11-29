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

/** The address ?demo opens the demo directly (handy to show the app on a phone). */
export function consumeDemoParam(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("demo")) return;
    sessionStorage.setItem(KEY, "1");
    url.searchParams.delete("demo");
    window.history.replaceState(null, "", url.pathname + (url.search || "") + url.hash);
  } catch {
    // no sessionStorage: the demo cannot be started this way
  }
}

/** Deletes the demo database (a no-op if there is none). */
export function deleteDemoData(): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DEMO_DB);
    // Blocked means another open connection will close shortly (the page is about to reload).
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

/** Starts a fresh demo in this tab. */
export async function startDemo(): Promise<void> {
  await deleteDemoData();
  try {
    sessionStorage.setItem(KEY, "1");
  } catch {
    return;
  }
  window.location.reload();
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
