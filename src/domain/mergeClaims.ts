/**
 * Bringing two copies of the same expense together (two devices, two windows, a file).
 *
 * The journal says who knows what: every action adds an entry. A copy whose journal holds all of the other's is
 * simply later, and the later copy is taken as it is (so undoing a payment or removing a line is respected).
 * Only when each copy has entries the other lacks were both changed separately: then they are combined line by line.
 */
import type { Claim, Item, JournalEntry, Timestamp } from "./types";
import { isClosed } from "./status";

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

/** One refund line changed on both sides: the latest one, but a payment recorded on either side is kept (payments add up: the larger total). */
function combineLines(latest: Item, other: Item): Item {
  if (other.received == null) return latest;
  if (latest.received == null) {
    return { ...latest, received: other.received, receivedDate: other.receivedDate, writeOff: other.writeOff };
  }
  return {
    ...latest,
    received: Math.max(latest.received, other.received),
    receivedDate: latest.receivedDate > other.receivedDate ? latest.receivedDate : other.receivedDate,
  };
}

function mergeLines(w: Claim, l: Claim, onlyW: JournalEntry[], onlyL: JournalEntry[]): Item[] {
  const timesW = new Set<Timestamp>(onlyW.map((e) => e.t));
  const timesL = new Set<Timestamp>(onlyL.map((e) => e.t));
  /** Changed since the two copies went separate ways: the line carries the time of the journal entry. */
  const changedW = (i: Item) => i.mod != null && timesW.has(i.mod);
  const changedL = (i: Item) => i.mod != null && timesL.has(i.mod);
  const inL = new Map(l.items.map((i) => [i.id, i]));
  const inW = new Set(w.items.map((i) => i.id));
  const out: Item[] = [];
  for (const i of w.items) {
    const o = inL.get(i.id);
    // Not in the other copy: added here, or removed there. Removed only if it is known to have existed before, unchanged since.
    if (!o) {
      if (i.mod == null || changedW(i)) out.push(i);
    } else if (sameContent(i, o)) out.push(i);
    else if (changedW(i) !== changedL(o)) out.push(changedW(i) ? i : o);
    else out.push((o.mod ?? 0) > (i.mod ?? 0) ? combineLines(o, i) : combineLines(i, o));
  }
  for (const o of l.items) if (!inW.has(o.id) && (o.mod == null || changedL(o))) out.push(o);
  return out;
}

/** The journals of both, each entry once, oldest first. */
function mergeJournals(a: JournalEntry[], b: JournalEntry[]): JournalEntry[] {
  const seen = new Map<string, JournalEntry>();
  for (const l of [...a, ...b]) if (!seen.has(entryKey(l))) seen.set(entryKey(l), l);
  return [...seen.values()].sort((x, y) => x.t - y.t || (x.text < y.text ? -1 : x.text > y.text ? 1 : 0));
}

/**
 * The expense both copies lead to. The result does not depend on the order of the two, and merging it again with
 * either copy changes nothing. Returns one of the copies itself when that copy is the answer.
 */
export function mergeClaims(a: Claim, b: Claim): Claim {
  if (a === b || (a.mod === b.mod && sameContent(a, b))) return a;
  if (untouched(a) !== untouched(b)) return untouched(a) ? b : a;
  const inA = new Set(a.log.map(entryKey));
  const inB = new Set(b.log.map(entryKey));
  const onlyA = a.log.filter((l) => !inB.has(entryKey(l)));
  const onlyB = b.log.filter((l) => !inA.has(entryKey(l)));
  const [w, l] = order(a, b, onlyA, onlyB);
  if (untouched(w)) return w;
  const [onlyW, onlyL] = w === a ? [onlyA, onlyB] : [onlyB, onlyA];
  if (!onlyL.length) return w;
  const log = mergeJournals(w.log, l.log);
  if (!onlyW.length) return { ...w, log };
  // The details of the expense (date, amount, sent, returned, cancelled…) come from the side that changed them last,
  // which is not always the one modified last: a note added later elsewhere must not undo "Mark as returned".
  const details = (l.infoMod ?? 0) > (w.infoMod ?? 0) ? l : w;
  const merged: Claim = { ...details, items: mergeLines(w, l, onlyW, onlyL), log, mod: w.mod };
  // Something came back to follow in an expense archived on the other side.
  return merged.archived && !isClosed(merged, "") ? { ...merged, archived: false } : merged;
}
