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
