/**
 * Recurring expenses: a model (label, type, amount, frequency, first date, optional end) that creates
 * ordinary expenses on their dates, automatically. Pure functions; the app calls `generateDue` at start-up
 * and whenever the day changes.
 *
 * - Each expense gets the fixed id `rec:<recurring id>:<date>`: two windows or devices creating the same
 *   occurrence produce the same record, which the merge keeps once.
 * - An occurrence is never created again once an expense with its id exists (even archived or cancelled) or
 *   was deleted for good.
 * - The created expense's `mod` is the occurrence date, not "now", so that a window that has not seen a
 *   later deletion cannot bring the expense back by creating it again.
 * - Changing a model only affects the dates after `from`: changing the first date or the frequency, ending a
 *   pause, or taking up again a model that had ended, moves `from` forward, so the past is never replayed. The
 *   expenses already created are theirs.
 */
import type { Claim, Doc, Frequency, Recurring, Timestamp, Ymd } from "./types";
import { SHOP_CATEGORY, CATEGORIES, FREQUENCIES } from "./types";
import { addDays, addMonths, endOfMonth, isSupportedDate } from "./dates";
import { createClaim, newId, type ClaimInput } from "./actions";
import { journal } from "./messages";
import { MAX_BUDGET } from "./money";

/** Safety limits: a mistaken start date must not create thousands of expenses. */
export const MAX_OCCURRENCES = 400;

const MONTHS: Record<Exclude<Frequency, "weekly">, number> = { monthly: 1, quarterly: 3, yearly: 12 };

export const claimIdFor = (r: Pick<Recurring, "id">, date: Ymd) => `rec:${r.id}:${date}`;
export const isGenerated = (c: Pick<Claim, "id">) => c.id.startsWith("rec:");
/** The recurring expense a generated expense comes from, "" for an ordinary expense. */
export const recurringIdOf = (claimId: string) => (claimId.startsWith("rec:") ? claimId.split(":")[1] ?? "" : "");

/** The `i`-th date (0 = start), keeping the start's day of the month (shortened in short months). */
function nth(r: Recurring, i: number): Ymd {
  if (r.frequency === "weekly") return addDays(r.start, 7 * i);
  const first = addMonths(r.start, i * MONTHS[r.frequency]);
  const day = Math.min(Number(r.start.slice(8)), Number(endOfMonth(first).slice(8)));
  return `${first.slice(0, 8)}${String(day).padStart(2, "0")}`;
}

/** Highest index searched: dates stay within about 1,000 years, so searches always end and dates keep their four-digit year. */
const lastIndex = (r: Pick<Recurring, "frequency">) => ({ weekly: 52_000, monthly: 12_000, quarterly: 4_000, yearly: 1_000 })[r.frequency];

/** Smallest index whose date is on or after `date` (dates only grow with the index). */
function firstIndexFrom(r: Recurring, date: Ymd): number {
  let lo = 0;
  let hi = lastIndex(r);
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (nth(r, mid) >= date) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Dates from the model's `from` (or its start, if later) up to `upTo`, within the end date. Computed from the
 * dates themselves, not by counting from the start: a model keeps working for as long as it runs. Only the most
 * recent MAX_OCCURRENCES are returned (a mistaken old date cannot flood the list).
 */
export function occurrences(r: Recurring, upTo: Ymd): Ymd[] {
  const last = r.end && r.end < upTo ? r.end : upTo;
  const first = firstIndexFrom(r, r.from > r.start ? r.from : r.start);
  const after = firstIndexFrom(r, addDays(last, 1)); // first index past `last`
  const out: Ymd[] = [];
  for (let i = Math.max(first, after - MAX_OCCURRENCES); i < after; i++) out.push(nth(r, i));
  return out;
}

/** The first date on or after `from` (and after the model's own `from`), "" when it has ended. */
export function nextOccurrence(r: Recurring, from: Ymd): Ymd {
  const wanted = [from, r.from, r.start].reduce((a, b) => (a > b ? a : b));
  const i = firstIndexFrom(r, wanted);
  if (i >= lastIndex(r)) return "";
  const d = nth(r, i);
  return r.end && d > r.end ? "" : d;
}

/** An instant that is always already past once the date has arrived in Paris (22:00 UTC the evening before, at the latest). */
const stampOf = (date: Ymd): Timestamp => Date.parse(`${date}T00:00:00Z`) - 2 * 3_600_000;

/**
 * The last change someone made to an expense, 0 if none. The expenses created by a recurring one and left as they are do not
 * count: they are dated by the calendar of the device, so they cannot tell whether its clock is right.
 */
export function lastChange(claims: Claim[]): Timestamp {
  return claims.reduce((t, c) => (c.mod > t && !(isGenerated(c) && c.mod === stampOf(c.id.slice(c.id.lastIndexOf(":") + 1))) ? c.mod : t), 0);
}

/** What the model would create today: the occurrences up to `today` that have no expense yet. */
export function dueOccurrences(doc: Doc, today: Ymd): { r: Recurring; date: Ymd }[] {
  const have = new Set(doc.claims.map((c) => c.id));
  const out: { r: Recurring; date: Ymd }[] = [];
  for (const r of doc.recurring ?? []) {
    if (r.paused) continue;
    for (const date of occurrences(r, today)) {
      const id = claimIdFor(r, date);
      if (!have.has(id) && !doc.deleted[id]) out.push({ r, date });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function inputOf(r: Recurring, date: Ymd): ClaimInput {
  return {
    date, label: r.label, category: r.category, store: "", practitioner: "", subcategory: r.subcategory, beneficiary: r.beneficiary, project: r.project, amount: r.amount,
    ref: "", notes: "", returnBy: "", returnedDate: "", tracking: "", refundMode: "original_payment",
    needsRequest: false, claimBy: "", sentDate: "",
    items: [], // no refund line: the amount to expect is not known in advance, and a line expecting nothing would only raise alerts
  };
}

/** Creates the missing expenses. Returns the same object when there is nothing to create. */
export function generateDue(doc: Doc, today: Ymd, now: Timestamp): Doc {
  const due = dueOccurrences(doc, today);
  if (!due.length) return doc;
  const made: Claim[] = [];
  for (const { r, date } of due) {
    try {
      const c = createClaim(inputOf(r, date), now);
      made.push({ ...c, id: claimIdFor(r, date), mod: stampOf(date), log: [...c.log, { t: now, text: journal.recurringCreated(r.label) }] });
    } catch {
      // A model that cannot produce a valid expense is skipped: it must not stop the others.
    }
  }
  return made.length ? { ...doc, claims: [...doc.claims, ...made] } : doc;
}

// ---------- editing ----------

export interface RecurringInput {
  /** Set when editing. */
  id?: string;
  label: string;
  category: Recurring["category"];
  subcategory: string;
  beneficiary: string;
  project: string;
  amount: number;
  frequency: Frequency;
  start: Ymd;
  end: Ymd;
}

function check(i: RecurringInput): void {
  if (!i.label.trim()) throw new Error("Label is required");
  if (!(CATEGORIES as readonly string[]).includes(i.category) || i.category === SHOP_CATEGORY) throw new Error("Unsupported type");
  if (!(FREQUENCIES as readonly string[]).includes(i.frequency)) throw new Error("Unsupported frequency");
  if (!Number.isInteger(i.amount) || i.amount <= 0 || i.amount > MAX_BUDGET) throw new Error("The amount must be above zero and reasonable");
  if (!isSupportedDate(i.start)) throw new Error("Start date is out of range");
  if (i.end && (!isSupportedDate(i.end) || i.end < i.start)) throw new Error("End date is before the start");
}

/** The last date an expense was created for, "" if none. */
function lastCreated(doc: Doc, id: string): Ymd {
  let last = "";
  for (const c of doc.claims) if (recurringIdOf(c.id) === id && c.date > last) last = c.date;
  return last;
}

/**
 * Adds a recurring expense, or changes the one with `input.id`. Changing the first date or the frequency of a model
 * that already created expenses moves `from` after the last one: the past is not replayed (and not duplicated). In the same
 * way a model that had ended, and whose last date is removed or put off, goes on from `today`.
 */
export function saveRecurring(doc: Doc, input: RecurringInput, today: Ymd, now: Timestamp): Doc {
  check(input);
  const list = doc.recurring ?? [];
  const prev = input.id ? list.find((r) => r.id === input.id) : undefined;
  const latest = (...dates: Ymd[]) => dates.reduce((a, b) => (a > b ? a : b));
  let from = prev?.from ?? input.start;
  if (prev) {
    const last = lastCreated(doc, prev.id);
    const rescheduled = prev.start !== input.start || prev.frequency !== input.frequency;
    if (rescheduled) from = last ? latest(input.start, prev.from, addDays(last, 1)) : input.start;
    const goesOn = !!prev.end && prev.end < today && (!input.end || input.end > prev.end);
    if (goesOn && (last || !rescheduled)) from = latest(from, today);
  }
  const next: Recurring = {
    id: prev?.id ?? newId(), label: input.label.trim().replace(/\s+/g, " "), category: input.category,
    subcategory: input.subcategory.trim(), beneficiary: input.beneficiary.trim(), project: input.project.trim(),
    amount: input.amount, frequency: input.frequency, start: input.start, end: input.end, from,
    paused: prev?.paused ?? false, mod: Math.max(now, (prev?.mod ?? 0) + 1),
  };
  return { ...doc, recurring: prev ? list.map((r) => (r.id === prev.id ? next : r)) : [...list, next] };
}

/** Pausing keeps everything; resuming continues from `today`: what fell due during the pause is not created. */
export function setRecurringPaused(doc: Doc, id: string, paused: boolean, today: Ymd, now: Timestamp): Doc {
  const list = doc.recurring ?? [];
  const r = list.find((x) => x.id === id);
  if (!r || r.paused === paused) return doc;
  const from = !paused && today > r.from ? today : r.from;
  return { ...doc, recurring: list.map((x) => (x.id === id ? { ...x, paused, from, mod: Math.max(now, x.mod + 1) } : x)) };
}

/** Removes the model for good; the expenses it already created stay. */
export function deleteRecurring(doc: Doc, id: string, now: Timestamp): Doc {
  const r = (doc.recurring ?? []).find((x) => x.id === id);
  if (!r) return doc;
  return { ...doc, recurring: (doc.recurring ?? []).filter((x) => x.id !== id), deleted: { ...doc.deleted, [id]: Math.max(now, r.mod + 1) } };
}
