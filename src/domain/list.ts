import type { Category, Claim, ClaimStatus, Ymd } from "./types";
import { claimStatus, nextDue } from "./status";
import { addDays, toYmd } from "./dates";
import { normKey } from "./report";

export const LIST_FILTERS = ["in_progress", "to_chase", "done", "refused_cancelled", "archived", "all"] as const;
export type ListFilter = (typeof LIST_FILTERS)[number];

/** Urgency order used for sorting. */
export const STATUS_PRIORITY: Record<ClaimStatus, number> = {
  late: 0, gap: 1, to_return: 2, to_send: 3, to_fill: 4, partial: 5, pending: 6, received: 7, no_refund: 7, refused: 8, cancelled: 9,
};
/** Recent everyday expenses come after what needs an action, before what only needs waiting. */
const RECENT_PRIORITY = 4.5;

const DAY_MS = 86_400_000;
/** An everyday expense stays in the default view this many days. */
export const RECENT_DAYS = 7;

/**
 * An expense without a refund noted or dated in the last days (or dated later): what was just entered must be
 * visible. One created by a recurring model counts by its date only, or a new model would bring in all its past.
 */
export function isRecentEveryday(c: Claim, today: Ymd): boolean {
  if (claimStatus(c, today) !== "no_refund") return false;
  const since = addDays(today, -RECENT_DAYS);
  if (c.date > since) return true;
  const created = c.id.startsWith("rec:") ? 0 : (c.log[0]?.t ?? 0);
  // The exact day (in Paris) is only worked out near the limit: it is slow, and lists hold thousands of expenses.
  if (created < Date.parse(since) - DAY_MS) return false;
  return created > Date.parse(since) + 3 * DAY_MS || toYmd(created) > since;
}

export function matchesFilter(c: Claim, f: ListFilter, today: Ymd): boolean {
  if (f === "all") return true;
  if (f === "archived") return c.archived;
  if (c.archived) return false;
  const s = claimStatus(c, today);
  switch (f) {
    case "in_progress": return isRecentEveryday(c, today) || !(s === "received" || s === "no_refund" || s === "refused" || s === "cancelled");
    case "to_chase": return s === "late" || s === "gap";
    case "done": return s === "received" || (s === "no_refund" && !isRecentEveryday(c, today));
    case "refused_cancelled": return s === "refused" || s === "cancelled";
  }
}

/** Free-text search over label, notes, reference, tracking number, documents, names of files and journal. */
/** Lower case without accents, so "lea" finds "Léa". */
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019\u02bc]/g, "'").replace(/\s+/g, " ").toLowerCase().trim();

export function matchesSearch(c: Claim, query: string, categoryLabel = ""): boolean {
  const q = fold(query);
  if (!q) return true;
  const hay = [c.label, c.notes, c.ref, categoryLabel, c.store, c.practitioner, c.subcategory, c.beneficiary, c.project, c.tracking,
    ...(c.docs ?? []).map((d) => d.label), ...(c.attachments ?? []).map((f) => f.name), ...c.log.map((l) => l.text)].join(" ");
  return fold(hay).includes(q);
}

export interface ListQuery {
  filter: ListFilter;
  search: string;
  category: Category | "all";
  /** Display name of each category, so searching "pharmacy" finds pharmacy claims. */
  categoryLabel?: (c: Category) => string;
}

/** What the order depends on, worked out once per expense. */
interface SortKey { priority: number; due: Ymd; date: Ymd; mod: number }
function sortKey(c: Claim, today: Ymd): SortKey {
  const priority = !c.archived && isRecentEveryday(c, today) ? RECENT_PRIORITY : STATUS_PRIORITY[claimStatus(c, today)];
  return { priority, due: priority < STATUS_PRIORITY.received ? nextDue(c, today) : "", date: c.date, mod: c.mod };
}
/** Dates are "YYYY-MM-DD": plain comparison is enough. */
const byDate = (a: Ymd, b: Ymd) => (a < b ? -1 : a > b ? 1 : 0);
function compareKeys(a: SortKey, b: SortKey): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  if (a.priority === RECENT_PRIORITY) return byDate(b.date, a.date) || b.mod - a.mod;
  if (a.priority >= STATUS_PRIORITY.received) return byDate(b.date, a.date);
  return byDate(a.due, b.due);
}

/** Urgent first, then the latest everyday expenses; open claims by next due date, closed ones by most recent date. */
export const compareClaims = (a: Claim, b: Claim, today: Ymd): number => compareKeys(sortKey(a, today), sortKey(b, today));

export function listClaims(claims: Claim[], q: ListQuery, today: Ymd): Claim[] {
  return claims
    .filter((c) =>
      matchesFilter(c, q.filter, today) &&
      (q.category === "all" || c.category === q.category) &&
      matchesSearch(c, q.search, q.categoryLabel?.(c.category)))
    .map((c) => ({ c, key: sortKey(c, today) }))
    .sort((a, b) => compareKeys(a.key, b.key))
    .map((x) => x.c);
}

/** Descriptions used before, most recent first, without duplicates (for suggestions). */
export function labelChoices(claims: Claim[], limit = 100): string[] {
  const seen = new Map<string, string>();
  for (const c of [...claims].sort((a, b) => b.date.localeCompare(a.date) || b.mod - a.mod)) {
    if (c.cancelled) continue;
    const key = normKey(c.label);
    if (key && !seen.has(key)) seen.set(key, c.label.trim());
  }
  return [...seen.values()].slice(0, limit);
}

/** The most recent expense with this description (ignoring case and accents), to model a new one on. */
export function latestByLabel(claims: Claim[], label: string): Claim | undefined {
  const key = normKey(label);
  if (!key) return undefined;
  return claims
    .filter((c) => !c.cancelled && normKey(c.label) === key)
    .sort((a, b) => b.date.localeCompare(a.date) || b.mod - a.mod)[0];
}
