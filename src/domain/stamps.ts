/**
 * When each part of an expense last changed. Two devices are merged part by part (see mergeClaims), so a claim sent on
 * one never undoes an amount corrected, a cancellation or a return recorded on the other.
 *
 * Records written before these times existed, or changed since by an older version of the app (which carries them along
 * without updating them), get theirs from the journal: its entries say what kind of change was made, and when.
 */
import type { Attachment, Claim, DocEntry, DocPart, InfoPart, Item, LinePart, Timestamp } from "./types";
import { entryTouches, type Touched } from "./messages";
import { isClosed } from "./status";

export const INFO_PARTS: Record<InfoPart, readonly (keyof Claim)[]> = {
  amount: ["amount"],
  date: ["date"],
  label: ["label"],
  kind: ["category", "store", "practitioner", "subcategory"],
  project: ["project"],
  beneficiary: ["beneficiary"],
  ref: ["ref"],
  notes: ["notes"],
  refundMode: ["refundMode"],
  returnBy: ["returnBy"],
  returned: ["returnedDate", "tracking"],
  request: ["needsRequest", "claimBy"],
  sent: ["sentDate"],
  cancelled: ["cancelled"],
  archived: ["archived"],
};
export const LINE_PARTS: Record<LinePart, readonly (keyof Item)[]> = {
  plan: ["source", "expected", "due"],
  money: ["received", "receivedDate", "writeOff"],
  refusal: ["refused", "refusedReason"],
  chase: ["lastChase"],
};
/** The same for a checklist entry. Checklists and files always carry their own times: no older data without them exists. */
export const DOC_PARTS: Record<DocPart, readonly (keyof DocEntry)[]> = { label: ["label"], sent: ["sent", "sentDate"] };
export const docParts = Object.keys(DOC_PARTS) as DocPart[];
export const infoParts = Object.keys(INFO_PARTS) as InfoPart[];
export const lineParts = Object.keys(LINE_PARTS) as LinePart[];

export const sameFields = <T extends object>(a: T, b: T, fields: readonly (keyof T)[]) => fields.every((f) => a[f] === b[f]);

export interface Stamps {
  info: Record<InfoPart, Timestamp>;
  /** Read in the journal only, by line. */
  lines: Map<string, Record<LinePart, Timestamp>>;
}

/**
 * The lines an entry is about: the journal names the source, not the line. When several lines share it, the ones that
 * still show what the entry did (paid, refused, chased, no longer paid or refused), else all of them. When none has it any more (the line was
 * removed, or its source changed), only a line that shows it.
 */
function linesOf(items: Item[], t: Touched): Item[] {
  if (!t.source) return items;
  const same = items.filter((i) => i.source === t.source);
  if (same.length === 1) return same;
  const shows = (i: Item) => t.clears ? same.length > 0 && (t.clears === "money" ? i.received == null : !i.refused) : (t.leaves === "money" ? i.received != null : t.leaves === "refusal" ? i.refused : t.leaves === "chase" && !!i.lastChase);
  const showing = (same.length ? same : items).filter(shows);
  return showing.length ? showing : same;
}

/** The time of the last change of each part; 0 = not known to have changed since the expense was created or stored. */
export function stampsOf(c: Claim): Stamps {
  const info = Object.fromEntries(infoParts.map((p) => [p, c.at?.[p] ?? 0])) as Stamps["info"];
  const lines: Stamps["lines"] = new Map(c.items.map((i) => [i.id, { plan: 0, money: 0, refusal: 0, chase: 0 }]));
  const seen = c.at?.seen ?? 0;
  for (const l of c.log) {
    if (l.t <= seen) continue;
    const touched = entryTouches(l.text);
    for (const p of touched.info === "all" ? infoParts : touched.info) info[p] = Math.max(info[p], l.t);
    for (const i of linesOf(c.items, touched)) {
      const times = lines.get(i.id)!;
      for (const p of touched.lines === "all" ? lineParts : touched.lines) times[p] = Math.max(times[p], l.t);
    }
  }
  return { info, lines };
}

export function lineStamps(i: Item, s: Stamps): Record<LinePart, Timestamp> {
  return Object.fromEntries(lineParts.map((p) => [p, Math.max(i.at?.[p] ?? 0, s.lines.get(i.id)?.[p] ?? 0)])) as Record<LinePart, Timestamp>;
}

const known = <K extends string>(times: Record<K, Timestamp>) => Object.fromEntries(Object.entries(times).filter(([, t]) => t)) as Partial<Record<K, Timestamp>>;

const byId = <T extends { id: string }>(list: readonly T[] = []) => new Map(list.map((x) => [x.id, x]));

/** The checklist after an action, each entry added or changed with the time of the action. */
function datedDocs(before: DocEntry[] | undefined, after: DocEntry[], now: Timestamp): DocEntry[] {
  const old = byId(before);
  return after.map((d) => {
    const o = old.get(d.id);
    if (!o) return { ...d, mod: now };
    const changed = docParts.filter((p) => !sameFields(o, d, DOC_PARTS[p]));
    return changed.length ? { ...d, mod: now, at: { ...o.at, ...Object.fromEntries(changed.map((p) => [p, now])) } } : d;
  });
}

function datedFiles(before: Attachment[] | undefined, after: Attachment[], now: Timestamp): Attachment[] {
  const old = byId(before);
  return after.map((f) => { const o = old.get(f.id); return o && o.docId === f.docId ? f : { ...f, mod: now }; });
}

/** An action done: adds its journal entry and records what it changed, by comparing the expense before and after. */
export function commit(before: Claim, after: Claim, text: string, now: Timestamp): Claim {
  // An archived expense that has something to follow again (a payment undone, a refusal reopened, a line added) leaves the archive.
  const next = after.archived && !isClosed(after, "") ? { ...after, archived: false } : after;
  const s = stampsOf(before);
  const info = { ...s.info };
  for (const p of infoParts) if (!sameFields(before, next, INFO_PARTS[p])) info[p] = now;
  const old = new Map(before.items.map((i) => [i.id, i]));
  const items = next.items.map((i) => {
    const o = old.get(i.id);
    if (!o) return { ...i, mod: now };
    const times = lineStamps(o, s);
    for (const p of lineParts) if (!sameFields(o, i, LINE_PARTS[p])) times[p] = now;
    const mod = Math.max(o.mod ?? 0, ...Object.values(times));
    return mod ? { ...i, mod, at: { ...o.at, ...known(times) } } : i; // a time only a newer version knows is kept
  });
  const docs = next.docs && { docs: datedDocs(before.docs, next.docs, now) };
  const attachments = next.attachments && { attachments: datedFiles(before.attachments, next.attachments, now) };
  return { ...next, items, ...docs, ...attachments, log: [...before.log, { t: now, text }], mod: now, at: { ...before.at, ...known(info), seen: now } };
}
