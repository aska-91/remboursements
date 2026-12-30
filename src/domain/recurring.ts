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
 * - Changing a model only affects the occurrences not yet created; the expenses already created are theirs.
 */
import type { Claim, Doc, Frequency, Recurring, Timestamp, Ymd } from "./types";
import { SHOP_CATEGORY, CATEGORIES, FREQUENCIES } from "./types";
import { addDays, addMonths, endOfMonth, isValidYmd } from "./dates";
import { createClaim, defaultItems, newId, type ClaimInput } from "./actions";
import { journal } from "./messages";
import { MAX_BUDGET } from "./money";

/** Safety limits: a mistaken start date must not create thousands of expenses. */
export const MAX_OCCURRENCES = 400;
const MAX_PER_RUN = 120;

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

/** Dates from the start up to `upTo` (included), within the end date. */
export function occurrences(r: Recurring, upTo: Ymd): Ymd[] {
  const out: Ymd[] = [];
  for (let i = 0; i < MAX_OCCURRENCES; i++) {
    const d = nth(r, i);
    if (d > upTo || (r.end && d > r.end)) break;
    out.push(d);
  }
  return out;
}

/** The first date after `today` (or today itself), "" when it has ended. */
export function nextOccurrence(r: Recurring, today: Ymd): Ymd {
  for (let i = 0; i < MAX_OCCURRENCES * 4; i++) {
    const d = nth(r, i);
    if (r.end && d > r.end) return "";
    if (d >= today) return d;
  }
  return "";
}

/** Noon UTC on the date: an instant that falls on that day in Paris and everywhere nearby. */
const stampOf = (date: Ymd): Timestamp => Date.parse(`${date}T12:00:00Z`);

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
  return out.sort((a, b) => a.date.localeCompare(b.date)).slice(0, MAX_PER_RUN);
}

function inputOf(r: Recurring, date: Ymd): ClaimInput {
  return {
    date, label: r.label, category: r.category, store: "", practitioner: "", subcategory: r.subcategory, beneficiary: r.beneficiary, project: r.project, amount: r.amount,
    ref: "", notes: "", returnBy: "", returnedDate: "", tracking: "", refundMode: "original_payment",
    needsRequest: false, claimBy: "", sentDate: "",
    items: defaultItems(r.category, date, r.amount),
  };
}

/** Creates the missing expenses. Returns the same object when there is nothing to create. */
export function generateDue(doc: Doc, today: Ymd, now: Timestamp): Doc {
  const due = dueOccurrences(doc, today);
  if (!due.length) return doc;
  const made = due.map(({ r, date }): Claim => {
    const c = createClaim(inputOf(r, date), now);
    return { ...c, id: claimIdFor(r, date), mod: stampOf(date), log: [...c.log, { t: now, text: journal.recurringCreated(r.label) }] };
  });
  return { ...doc, claims: [...doc.claims, ...made] };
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
  if (!isValidYmd(i.start) || !/^(19[5-9]\d|20\d\d|21[0-4]\d)-/.test(i.start)) throw new Error("Start date is out of range");
  if (i.end && (!isValidYmd(i.end) || i.end < i.start)) throw new Error("End date is before the start");
}

/** Adds a recurring expense, or changes the one with `input.id`. */
export function saveRecurring(doc: Doc, input: RecurringInput, now: Timestamp): Doc {
  check(input);
  const list = doc.recurring ?? [];
  const prev = input.id ? list.find((r) => r.id === input.id) : undefined;
  const group = input.category;
  const next: Recurring = {
    id: prev?.id ?? newId(), label: input.label.trim().replace(/\s+/g, " "), category: group,
    subcategory: input.subcategory.trim(), beneficiary: input.beneficiary.trim(), project: input.project.trim(),
    amount: input.amount, frequency: input.frequency, start: input.start, end: input.end,
    paused: prev?.paused ?? false, mod: Math.max(now, (prev?.mod ?? 0) + 1),
  };
  return { ...doc, recurring: prev ? list.map((r) => (r.id === prev.id ? next : r)) : [...list, next] };
}

export function setRecurringPaused(doc: Doc, id: string, paused: boolean, now: Timestamp): Doc {
  const list = doc.recurring ?? [];
  const r = list.find((x) => x.id === id);
  if (!r || r.paused === paused) return doc;
  return { ...doc, recurring: list.map((x) => (x.id === id ? { ...x, paused, mod: Math.max(now, x.mod + 1) } : x)) };
}

/** Removes the model for good; the expenses it already created stay. */
export function deleteRecurring(doc: Doc, id: string, now: Timestamp): Doc {
  const r = (doc.recurring ?? []).find((x) => x.id === id);
  if (!r) return doc;
  return { ...doc, recurring: (doc.recurring ?? []).filter((x) => x.id !== id), deleted: { ...doc.deleted, [id]: Math.max(now, r.mod + 1) } };
}
