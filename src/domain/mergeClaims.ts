/**
 * Bringing two copies of the same expense together (two devices, two windows, a file).
 *
 * The journal says who knows what: every action adds an entry. A copy whose journal holds all of the other's is
 * simply later, and the later copy is taken as it is (so undoing a payment or removing a line is respected).
 * Only when each copy has entries the other lacks were both changed separately: then every part of the expense and of
 * each line (see stamps.ts) comes from the copy that changed it, or, when both did, from the latest change.
 *
 * Known limits:
 * - The same part changed on both sides keeps one value. The journal keeps both actions and `needsCheck` says so.
 * - Payments on the same line add up when the journals prove them. The same amount on both sides counts once (entered
 *   twice, perhaps on another day), and a sum above what is expected is not made: the larger total stays. Once a payment
 *   was undone on one side while the other side changed the same money, the latest action wins. `needsCheck` says so.
 * - Two lines of the same source cannot be told apart in the journal: there the latest change of the money wins.
 * - A field this version does not know is kept from whichever copy has it, the later copy's when both do.
 * - Merging is commutative and idempotent but not associative: with three devices that all changed the same part, the
 *   value kept can depend on who met whom first. The devices agree again once each has received the others' result.
 */
import type { Claim, Item, JournalEntry, Timestamp } from "./types";
import { SHOP_CATEGORY, groupOf } from "./types";
import { entryTouches, readPayment, undoesPayment } from "./messages";
import { isClosed } from "./status";
import { INFO_PARTS, LINE_PARTS, infoParts, lineParts, lineStamps, sameFields, stampsOf, type Stamps } from "./stamps";

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";

/** Same content, whatever the order of the fields. */
export function sameContent(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!isObject(a) || !isObject(b) || Array.isArray(a) !== Array.isArray(b)) return Number.isNaN(a) && Number.isNaN(b);
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => Object.hasOwn(b, k) && sameContent(a[k], b[k]));
}

/** Text of a value that does not depend on the order of its fields. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join()}]`;
  if (isObject(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join()}}`;
  return JSON.stringify(v) ?? "null";
}

/** Any two devices choose the same one of two records modified at the same instant. */
export function firstByContent<T>(a: T, b: T): T {
  return canonical(b) < canonical(a) ? b : a;
}

const entryKey = (l: JournalEntry) => `${l.t}\n${l.text}`;
const lastEntry = (c: Claim) => c.log.reduce((t, l) => Math.max(t, l.t), 0);

/** Created automatically by a recurring model and never touched: `mod` is its date, before its journal. Every device makes its own. */
const untouched = (c: Claim) => c.id.startsWith("rec:") && c.mod < lastEntry(c);

/** The copy to start from, then the other: the most recently modified; at the same instant, the one that knows more. */
function order(a: Claim, b: Claim, onlyA: JournalEntry[], onlyB: JournalEntry[]): [Claim, Claim] {
  if (a.mod !== b.mod) return a.mod > b.mod ? [a, b] : [b, a];
  if (!onlyA.length !== !onlyB.length) return onlyB.length ? [b, a] : [a, b];
  // An older version of the app rewrites records without their campaign, keeping `mod`.
  if (!a.project !== !b.project) return a.project ? [a, b] : [b, a];
  if (untouched(a) && lastEntry(a) !== lastEntry(b)) return lastEntry(a) > lastEntry(b) ? [a, b] : [b, a];
  return firstByContent(a, b) === a ? [a, b] : [b, a];
}

/** One of the two copies, with what only its journal has. */
interface Side {
  claim: Claim;
  only: JournalEntry[];
  /** Times of these entries: a part stamped with one of them was changed since the two copies went separate ways. */
  times: Set<Timestamp>;
  stamps: Stamps;
}

/** Which side a part is taken from: the only one that changed it, else the latest change. "tie": the times say nothing. */
function choose(w: Side, tw: Timestamp, l: Side, tl: Timestamp): { from: "w" | "l" | "tie"; both: boolean } {
  const cw = w.times.has(tw), cl = l.times.has(tl);
  if (cw !== cl) return { from: cw ? "w" : "l", both: false };
  return { from: tw === tl ? "tie" : tw > tl ? "w" : "l", both: cw };
}

const copyFields = <T extends object>(to: T, from: T, fields: readonly (keyof T)[]) => { for (const f of fields) to[f] = from[f]; };

/** True when the source tells the lines of this claim apart: the journal names the source of a line, not the line. */
const alone = (c: Claim, i: Item) => c.items.filter((x) => x.source === i.source).length === 1;

/** What only this side's journal says about the money of a line: payments, undone payments, gaps accepted or reopened. */
function moneyEntries(side: Side, i: Item): JournalEntry[] {
  return side.only.filter((l) => { const t = entryTouches(l.text); return t.source === i.source && t.lines.includes("money"); });
}
const payments = (log: JournalEntry[], i: Item): number[] => log.flatMap((l) => { const p = readPayment(l.text); return p?.source === i.source ? [p.amount] : []; });
const sum = (n: number[]) => n.reduce((s, x) => s + x, 0);

/** `from` without the amounts of `taken`, each used once. */
function without(from: number[], taken: number[]): number[] {
  const left = [...taken];
  return from.filter((x) => { const k = left.indexOf(x); if (k >= 0) left.splice(k, 1); return k < 0; });
}

/**
 * What a line has received once the payments only one side knows are added to the total both knew. A copy that already
 * went through a merge is no special case: its journal says which payments of its total the other side has not seen.
 * The same amount on both sides is one payment entered twice, even on two dates (the form suggests the day it is
 * entered). When the journals do not add up, or give more than expected, the larger total: money received is not lost.
 */
function addedUp(w: Side, a: Item, l: Side, b: Item, expected: number): number {
  const ta = a.received ?? 0, tb = b.received ?? 0;
  const larger = Math.max(ta, tb);
  let pa = payments(w.only, a), pb = payments(l.only, b);
  const known = payments(w.claim.log.filter((e) => !w.only.includes(e)), a);
  const before = Math.max(ta - sum(pa), tb - sum(pb));
  // An earlier merge counted one payment entered twice only once: its journal has one more than its total.
  const counted = (total: number, paid: number[]) => {
    const twins = [...known];
    for (const p of paid) {
      const k = twins.indexOf(p);
      if (total - sum(paid) >= before || k < 0) continue;
      twins.splice(k, 1);
      paid = without(paid, [p]);
    }
    return total - sum(paid) === before ? paid : undefined;
  };
  const xa = counted(ta, pa), xb = counted(tb, pb);
  if (before < 0 || !xa || !xb) return larger;
  pa = xa; pb = xb;
  const total = before + sum(pa) + sum(without(pb, pa));
  return expected > 0 && total > expected ? larger : total; // nothing expected = not known yet
}

/**
 * The money of a line that a side changed: undefined when none did, or when the journals cannot tell the lines apart (the
 * times decide then). `both`: each side changed it. Payments add up; an undone payment makes the latest action win; a gap is accepted or
 * open as the latest action left it.
 */
function mergeMoney(w: Side, a: Item, l: Side, b: Item, expected: number): (Pick<Item, "received" | "receivedDate" | "writeOff"> & { both: boolean }) | undefined {
  if (a.source !== b.source || !alone(w.claim, a) || !alone(l.claim, b)) return undefined;
  const ea = moneyEntries(w, a), eb = moneyEntries(l, b);
  if (!ea.length && !eb.length) return undefined;
  // Only one side did something the other has not seen: its total is the later one, whatever the times say.
  if (!ea.length || !eb.length) { const { received, receivedDate, writeOff } = ea.length ? a : b; return { received, receivedDate, writeOff, both: false }; }
  const last = (e: JournalEntry[]) => Math.max(...e.map((x) => x.t));
  const [x, y] = [last(ea), last(eb)];
  const latest = x === y ? ((b.received ?? -1) > (a.received ?? -1) ? b : a) : x > y ? a : b;
  const { receivedDate, writeOff } = latest;
  if ([...ea, ...eb].some((e) => undoesPayment(e.text))) return { received: latest.received, receivedDate, writeOff, both: true };
  if (a.received == null && b.received == null) return { received: null, receivedDate, writeOff, both: true };
  const received = addedUp(w, a, l, b, expected);
  return {
    received,
    receivedDate: a.receivedDate > b.receivedDate ? a.receivedDate : b.receivedDate,
    writeOff: writeOff && received < expected, // nothing is missing any more
    both: true,
  };
}

function mergeLine(w: Side, a: Item, l: Side, b: Item): { line: Item; check: boolean } {
  const ta = lineStamps(a, w.stamps), tb = lineStamps(b, l.stamps);
  // The same payment entered on both devices, or two payments that happen to be equal: one is kept, someone should look.
  const twice = payments(w.only, a).length > 0 && payments(l.only, b).length > 0 &&
    ((alone(w.claim, a) && alone(l.claim, b)) || choose(w, ta.money, l, tb.money).both);
  if (sameContent(a, b)) return { line: a, check: twice };
  const line: Item = withUnknown({ ...a }, b);
  const at: Item["at"] = { ...b.at, ...a.at };
  let check = twice;
  for (const p of lineParts) {
    const fields = LINE_PARTS[p];
    const differ = !sameFields(a, b, fields);
    const { from, both } = choose(w, ta[p], l, tb[p]);
    // Same time, different totals: one of them is the sum made by an earlier merge.
    const other = from === "l" || (from === "tie" && p === "money" && (b.received ?? -1) > (a.received ?? -1));
    if (other) copyFields(line, b, fields);
    const t = other ? tb[p] : ta[p];
    if (t) at[p] = t;
    if (both && differ) check = true;
    const found = p === "money" && mergeMoney(w, a, l, b, line.expected);
    if (!found) continue;
    const { both: bothPaid, ...money } = found;
    if (bothPaid && differ) check = true;
    Object.assign(line, money);
    at.money = Math.max(ta.money, tb.money);
  }
  // A payment on one side, a refusal on the other: the money is a fact.
  if (line.refused && line.received != null && !(a.refused && a.received != null) && !(b.refused && b.received != null)) {
    line.refused = false;
    line.refusedReason = "";
    check = true;
  }
  const mod = Math.max(a.mod ?? 0, b.mod ?? 0, ...Object.values(at));
  return { line: { ...line, ...(mod ? { mod, at } : {}) }, check };
}

function mergeLines(w: Side, l: Side): { items: Item[]; check: boolean } {
  let check = false;
  const inL = new Map(l.claim.items.map((i) => [i.id, i]));
  const inW = new Set(w.claim.items.map((i) => i.id));
  /** A line only one side has: added or changed there since (kept), or removed by the other (it stays removed). */
  const only = (side: Side, i: Item): Item[] => {
    const parts = Object.values(lineStamps(i, side.stamps));
    if (!side.times.has(i.mod ?? 0) && !parts.some((t) => side.times.has(t))) return [];
    if (Object.values(i.at ?? {}).some((t) => side.times.has(t))) check = true; // removed there, but changed here
    return [i];
  };
  const items = w.claim.items.flatMap((i) => {
    const o = inL.get(i.id);
    if (!o) return only(w, i);
    const m = mergeLine(w, i, l, o);
    check ||= m.check;
    return [m.line];
  });
  for (const o of l.claim.items) if (!inW.has(o.id)) items.push(...only(l, o));
  return { items, check };
}

/** The journals of both, each entry once, oldest first. */
function mergeJournals(a: JournalEntry[], b: JournalEntry[]): JournalEntry[] {
  const seen = new Map<string, JournalEntry>();
  for (const l of [...a, ...b]) if (!seen.has(entryKey(l))) seen.set(entryKey(l), l);
  return [...seen.values()].sort((x, y) => x.t - y.t || (x.text < y.text ? -1 : x.text > y.text ? 1 : 0));
}

function combine(w: Side, l: Side): { claim: Claim; check: boolean } {
  const { items, check: checkLines } = mergeLines(w, l);
  let check = checkLines;
  const log = mergeJournals(w.claim.log, l.claim.log);
  const merged: Claim = withUnknown({ ...w.claim, items, log }, l.claim);
  const at: NonNullable<Claim["at"]> = { ...l.claim.at, ...w.claim.at, seen: Math.max(lastEntry(merged), w.claim.at?.seen ?? 0, l.claim.at?.seen ?? 0) };
  for (const p of infoParts) {
    const { from, both } = choose(w, w.stamps.info[p], l, l.stamps.info[p]);
    if (from === "l") copyFields(merged, l.claim, INFO_PARTS[p]);
    const t = (from === "l" ? l : w).stamps.info[p];
    if (t) at[p] = t;
    if (both && !sameFields(w.claim, l.claim, INFO_PARTS[p])) check = true;
  }
  merged.at = at;
  // "To send myself" unticked on one side, sent on the other.
  const odd = (c: Claim) => !!c.sentDate && !c.needsRequest;
  if (odd(merged) && !odd(w.claim) && !odd(l.claim)) check = true;
  // The kind of expense from one side and the steps from the other: only what this kind has is kept, as in the form.
  const clear = (fields: readonly ("returnBy" | "returnedDate" | "tracking" | "claimBy" | "sentDate" | "project")[]) => {
    for (const f of fields) if (merged[f]) { merged[f] = ""; check = true; }
  };
  const wasShop = w.claim.category === SHOP_CATEGORY;
  if (wasShop !== (l.claim.category === SHOP_CATEGORY)) {
    if (merged.category !== SHOP_CATEGORY) clear(["returnBy", "returnedDate", "tracking"]);
    else {
      clear(["claimBy", "sentDate"]);
      merged.needsRequest = false;
    }
  }
  if (groupOf(merged.category) === "health" && groupOf(w.claim.category) !== groupOf(l.claim.category)) clear(["project"]);
  // Something came back to follow in an expense archived on the other side.
  if (merged.archived && !isClosed(merged, "")) merged.archived = false;
  return { claim: merged, check };
}

/** Adds to `to` what only `from` has: fields written by a newer version of the app. */
function withUnknown<T extends object>(to: T, from: T): T {
  for (const k of Object.keys(from) as (keyof T)[]) if (k !== "at" && k !== "mod" && !Object.hasOwn(to, k)) to[k] = from[k];
  return to;
}

/** The later copy as it is, with the unknown fields (of the expense and of its lines) that only the other one has. */
function later(w: Claim, l: Claim): Claim {
  const missing = <T extends { at?: object }>(x: T, y: T) =>
    Object.keys(y).some((k) => k !== "at" && k !== "mod" && !Object.hasOwn(x, k));
  const inL = new Map(l.items.map((i) => [i.id, i]));
  const items = w.items.map((i) => { const o = inL.get(i.id); return o && missing(i, o) ? withUnknown({ ...i }, o) : i; });
  if (!missing(w, l) && items.every((i, k) => i === w.items[k])) return w;
  return withUnknown({ ...w, items }, l);
}

function resolve(a: Claim, b: Claim): { claim: Claim; check: boolean } {
  const as = (claim: Claim) => ({ claim, check: false });
  if (a === b || (a.mod === b.mod && sameContent(a, b))) return as(a);
  if (untouched(a) !== untouched(b)) return as(untouched(a) ? later(b, a) : later(a, b));
  const inA = new Set(a.log.map(entryKey));
  const inB = new Set(b.log.map(entryKey));
  const onlyA = a.log.filter((l) => !inB.has(entryKey(l)));
  const onlyB = b.log.filter((l) => !inA.has(entryKey(l)));
  const [w, l] = order(a, b, onlyA, onlyB);
  if (untouched(w)) return as(later(w, l));
  const [onlyW, onlyL] = w === a ? [onlyA, onlyB] : [onlyB, onlyA];
  if (!onlyL.length) return as(later(w, l));
  if (!onlyW.length) return as({ ...later(w, l), log: mergeJournals(w.log, l.log) });
  const side = (claim: Claim, only: JournalEntry[]): Side => ({ claim, only, times: new Set(only.map((e) => e.t)), stamps: stampsOf(claim) });
  return combine(side(w, onlyW), side(l, onlyL));
}

/**
 * The expense both copies lead to. The result does not depend on the order of the two, and merging it again with
 * either copy changes nothing. Returns one of the copies itself when that copy is the answer.
 */
export const mergeClaims = (a: Claim, b: Claim): Claim => resolve(a, b).claim;

/** True when the same thing was changed on both sides, so that the merge had to choose: someone should look at the result. */
export const needsCheck = (a: Claim, b: Claim): boolean => resolve(a, b).check;
