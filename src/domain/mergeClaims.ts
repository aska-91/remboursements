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
 * - Payments on the same line add up when the journals prove them, and a cancelled receipt only takes away what its author
 *   knew (see mergePayments.ts). The same amount on both sides counts once (entered twice, perhaps on another day), and a
 *   sum above what is expected is not made: the larger total stays. `needsCheck` says so.
 * - The journal does not name the payment that was cancelled. When a receipt was cancelled and either amounts repeat or the
 *   sum is above what is expected, the total can be wrong: too high, or too low, up to a payment that disappears. The import
 *   that makes it wrong always says "to be checked"; a device that then takes the result (its journal is contained in it)
 *   gets the wrong total without a word. Nothing cancelled, or different amounts under the ceiling: no error in the
 *   simulations of tests/mergePayments.test.ts. The journal itself is always complete.
 * - Above what is expected, which total stays depends on who met whom; it can go down to that of another device.
 * - Two lines of the same source cannot be told apart in the journal: there the latest change of the money wins.
 * - The checklist of documents and the files are merged entry by entry, like the lines. Only the description of a file is
 *   merged: its content stays on the device where it was added, unless a backup that includes the files is imported.
 * - A field this version does not know is kept from whichever copy has it, the later copy's when both do.
 * - Merging is commutative and idempotent but not associative: with three devices that all changed the same part, the
 *   value kept can depend on who met whom first. The devices agree again once each has received the others' result.
 */
import type { Attachment, Claim, DocEntry, Item, JournalEntry, LinePart, Timestamp } from "./types";
import { SHOP_CATEGORY, groupOf } from "./types";
import { entryTouches, readPayment, undoesPayment } from "./messages";
import { combineMoney, type MoneyEvent } from "./mergePayments";
import { isClosed } from "./status";
import { DOC_PARTS, INFO_PARTS, LINE_PARTS, docParts, infoParts, lineParts, lineStamps, sameFields, stampsOf, type Stamps } from "./stamps";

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
const moneyEvents = (log: JournalEntry[], i: Item): MoneyEvent[] => log.flatMap((l) => {
  const p = readPayment(l.text);
  if (p) return p.source === i.source ? [{ t: l.t, amount: p.amount }] : [];
  return undoesPayment(l.text) && entryTouches(l.text).source === i.source ? [{ t: l.t }] : [];
});
const paidOn = (side: Side, i: Item) => moneyEvents(side.only, i).some((e) => e.amount);

/**
 * The money of a line that a side changed: undefined when none did, or when the journals cannot tell the lines apart (the
 * times decide then). `both`: each side changed it. What was received is worked out from the journals (mergePayments.ts); a
 * gap is accepted or open as the latest action left it.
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
  const known = moneyEvents(w.claim.log.filter((e) => !w.only.includes(e)), a);
  const { total: received, counts } = combineMoney({ total: a.received, own: moneyEvents(w.only, a) }, { total: b.received, own: moneyEvents(l.only, b) }, known, expected);
  const dates = [counts[0] ? a.receivedDate : "", counts[1] ? b.receivedDate : ""].sort();
  return {
    received,
    receivedDate: received == null ? "" : dates[1] || latest.receivedDate,
    // Nothing is missing any more, or more than what was accepted (a receipt was cancelled on the other side).
    writeOff: latest.writeOff && received != null && received < expected && received >= (latest.received ?? 0),
    both: true,
  };
}

/**
 * A line kept as it is, with the times its changes have in the journal: once merged, the journal is no longer read for them
 * (`at.seen`), and a line without times would look never changed at the next merge, and lose what it holds.
 */
function dated(i: Item, stamps: Record<LinePart, Timestamp>): Item {
  const at: NonNullable<Item["at"]> = { ...i.at };
  for (const p of lineParts) if (stamps[p]) at[p] = stamps[p];
  const mod = Math.max(i.mod ?? 0, ...Object.values(at));
  return mod && !sameContent([mod, at], [i.mod, i.at]) ? { ...i, mod, at } : i;
}

function mergeLine(w: Side, a: Item, l: Side, b: Item): { line: Item; check: boolean } {
  const ta = lineStamps(a, w.stamps), tb = lineStamps(b, l.stamps);
  // The same payment entered on both devices, or two payments that happen to be equal: one is kept, someone should look.
  const twice = paidOn(w, a) && paidOn(l, b) &&
    ((alone(w.claim, a) && alone(l.claim, b)) || choose(w, ta.money, l, tb.money).both);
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
    if (bothPaid && (differ || money.received !== a.received)) check = true;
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
    const parts = lineStamps(i, side.stamps);
    if (!side.times.has(i.mod ?? 0) && !Object.values(parts).some((t) => side.times.has(t))) return [];
    // Removed there, but changed here. Without times of its own, a line just added cannot be told from one that was edited.
    if ([...Object.values(i.at ?? {}), parts.money, parts.refusal, parts.chase].some((t) => side.times.has(t))) check = true;
    return [dated(i, parts)];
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

/**
 * The checklist or the files of both, by id. What only one side has was added or changed there since (kept), or removed by
 * the other (it stays removed), exactly as for the refund lines.
 */
function mergeOwn<T extends { id: string; mod?: Timestamp; at?: object }>(w: Side, a: T[], l: Side, b: T[], both: (a: T, b: T) => { x: T; check: boolean }): { list: T[]; check: boolean } {
  let check = false;
  const only = (side: Side, x: T): T[] => {
    const edited = Object.values(x.at ?? {}).some((t) => side.times.has(t as Timestamp));
    if (edited) check = true; // removed there, changed here
    return edited || side.times.has(x.mod ?? 0) ? [x] : [];
  };
  const inB = new Map(b.map((x) => [x.id, x]));
  const inA = new Set(a.map((x) => x.id));
  const list = a.flatMap((x) => {
    const o = inB.get(x.id);
    if (!o) return only(w, x);
    const m = both(x, o);
    check ||= m.check;
    return [m.x];
  });
  for (const x of b) if (!inA.has(x.id)) list.push(...only(l, x));
  return { list, check };
}

function mergeDocs(w: Side, l: Side): { list: DocEntry[]; check: boolean } {
  return mergeOwn<DocEntry>(w, w.claim.docs ?? [], l, l.claim.docs ?? [], (a, b) => {
    const x = withUnknown({ ...a }, b);
    const at: NonNullable<DocEntry["at"]> = { ...b.at, ...a.at };
    let check = false;
    for (const p of docParts) {
      const ta = a.at?.[p] ?? 0, tb = b.at?.[p] ?? 0;
      const { from, both } = choose(w, ta, l, tb);
      if (from === "l") copyFields(x, b, DOC_PARTS[p]);
      const t = from === "l" ? tb : ta;
      if (t) at[p] = t;
      if (both && !sameFields(a, b, DOC_PARTS[p])) check = true;
    }
    const mod = Math.max(a.mod ?? 0, b.mod ?? 0);
    return { x: { ...x, ...(mod ? { mod } : {}), ...(Object.keys(at).length ? { at } : {}) }, check };
  });
}

function mergeFiles(w: Side, l: Side): { list: Attachment[]; check: boolean } {
  return mergeOwn<Attachment>(w, w.claim.attachments ?? [], l, l.claim.attachments ?? [], (a, b) => {
    // Only the document it is filed under can change.
    const { from } = choose(w, a.mod ?? 0, l, b.mod ?? 0);
    return { x: from === "l" ? withUnknown({ ...b }, a) : withUnknown({ ...a }, b), check: false };
  });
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
  if (w.claim.docs || l.claim.docs) {
    const docs = mergeDocs(w, l);
    merged.docs = docs.list;
    check ||= docs.check;
  }
  if (w.claim.attachments || l.claim.attachments) {
    const files = mergeFiles(w, l);
    merged.attachments = files.list;
    check ||= files.check;
  }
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
  const each = <T extends { id: string; at?: object }>(list: T[], other: T[] = []): T[] => {
    const inL = new Map(other.map((x) => [x.id, x]));
    const out = list.map((x) => { const o = inL.get(x.id); return o && missing(x, o) ? withUnknown({ ...x }, o) : x; });
    return out.every((x, k) => x === list[k]) ? list : out;
  };
  const items = each(w.items, l.items);
  const docs = w.docs && each(w.docs, l.docs);
  const attachments = w.attachments && each(w.attachments, l.attachments);
  if (!missing(w, l) && items === w.items && docs === w.docs && attachments === w.attachments) return w;
  return withUnknown({ ...w, items, ...(docs ? { docs } : {}), ...(attachments ? { attachments } : {}) }, l);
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
