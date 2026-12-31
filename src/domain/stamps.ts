/**
 * When each part of an expense last changed. Two devices are merged part by part (see mergeClaims), so a claim sent on
 * one never undoes an amount corrected, a cancellation or a return recorded on the other.
 *
 * Records written before these times existed, or changed since by an older version of the app (which carries them along
 * without updating them), get theirs from the journal: its entries say what kind of change was made, and when.
 */
import type { Claim, InfoPart, Item, LinePart, Timestamp } from "./types";
import { entryTouches } from "./messages";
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
export const infoParts = Object.keys(INFO_PARTS) as InfoPart[];
export const lineParts = Object.keys(LINE_PARTS) as LinePart[];

export const sameFields = <T extends object>(a: T, b: T, fields: readonly (keyof T)[]) => fields.every((f) => a[f] === b[f]);

export interface Stamps {
  info: Record<InfoPart, Timestamp>;
  /** Read in the journal only: which line an entry is about is not recorded, so it stands for every line. */
  lines: Record<LinePart, Timestamp>;
}

/** The time of the last change of each part; 0 = not known to have changed since the expense was created or stored. */
export function stampsOf(c: Claim): Stamps {
  const info = Object.fromEntries(infoParts.map((p) => [p, c.at?.[p] ?? 0])) as Stamps["info"];
  const lines: Stamps["lines"] = { plan: 0, money: 0, refusal: 0, chase: 0 };
  const seen = c.at?.seen ?? 0;
  for (const l of c.log) {
    if (l.t <= seen) continue;
    const touched = entryTouches(l.text);
    for (const p of touched.info === "all" ? infoParts : touched.info) info[p] = Math.max(info[p], l.t);
    for (const p of touched.lines === "all" ? lineParts : touched.lines) lines[p] = Math.max(lines[p], l.t);
  }
  return { info, lines };
}

export function lineStamps(i: Item, s: Stamps): Record<LinePart, Timestamp> {
  return Object.fromEntries(lineParts.map((p) => [p, Math.max(i.at?.[p] ?? 0, s.lines[p])])) as Record<LinePart, Timestamp>;
}

const known = <K extends string>(times: Record<K, Timestamp>) => Object.fromEntries(Object.entries(times).filter(([, t]) => t)) as Partial<Record<K, Timestamp>>;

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
    return mod ? { ...i, mod, at: known(times) } : i;
  });
  return { ...next, items, log: [...before.log, { t: now, text }], mod: now, at: { ...known(info), seen: now } };
}
