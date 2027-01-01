/**
 * A message to show once the page has been reloaded (why it was, or what went wrong just before). Kept for this tab only,
 * and as a word, not as text: it is written in the language the app has then.
 */
const KEY = "refund-tracker-notice";
export const NOTICES = ["updated", "eraseFile"] as const;
export type Notice = (typeof NOTICES)[number];

export function leaveNotice(n: Notice): void {
  try {
    sessionStorage.setItem(KEY, n);
  } catch {
    // not kept: the page is reloaded without a word
  }
}

/** The message left before the reload, given once. */
export function takeNotice(): Notice | null {
  try {
    const n = sessionStorage.getItem(KEY) as Notice | null;
    sessionStorage.removeItem(KEY);
    return n && NOTICES.includes(n) ? n : null;
  } catch {
    return null;
  }
}

const FILES_KEY = "refund-tracker-adding";
/** How many files were chosen, and how many are added so far. Kept until the last one: what is found after a reload was interrupted. */
export function noteAdding(p: { added: number; of: number } | null): void {
  try {
    if (p) sessionStorage.setItem(FILES_KEY, JSON.stringify(p));
    else sessionStorage.removeItem(FILES_KEY);
  } catch {
    // not kept: an interruption is not said
  }
}

/** Files whose addition was cut short by the last reload, given once. Null when all of them had been added. */
export function takeInterrupted(): { added: number; of: number } | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(FILES_KEY) ?? "null") as { added?: unknown; of?: unknown } | null;
    sessionStorage.removeItem(FILES_KEY);
    return p && Number.isInteger(p.added) && Number.isInteger(p.of) && Number(p.added) < Number(p.of) ? (p as { added: number; of: number }) : null;
  } catch {
    return null;
  }
}
