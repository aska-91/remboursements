/**
 * Reading untrusted data (stored, imported or from the prototype) into clean
 * objects, and merging two data sets without losing anything.
 */
import type { Attachment, Budget, Category, Claim, Doc, DocEntry, Frequency, Item, JournalEntry, Recurring, RefundMode, Source } from "./types";
import { CATEGORIES, categoriesOf, FAMILIES, FREQUENCIES, GROUPS, REFUND_MODES, SHOP_CATEGORY, SOURCES } from "./types";
import { cleanDate, isSupportedDate, isValidYmd, MAX_DATE, MIN_DATE, today } from "./dates";
import { settleClaimTimes, settleTime } from "./clock";
import { toCents } from "./money";
import { newId } from "./actions";
import { cleanFileName, cleanLabel, MAX_FILE_BYTES, MAX_LIST } from "./documents";
import { recurringIdOf } from "./recurring";
import { firstByContent, mergeClaims, needsCheck, sameContent } from "./mergeClaims";
import { normKey } from "./normKey";
import { MAX_BUDGET, MAX_TYPED } from "./money";

/** Values used by the single-file prototype (French labels, amounts in euros). */
const LEGACY_CATEGORIES: Record<string, Category> = {
  "Médecin généraliste": "gp",
  "Médecin spécialiste": "specialist",
  "Pharmacie": "pharmacy",
  "Dentiste / Optique": "dental_optical",
  "Examens / Analyses": "lab_tests",
  "Retour d'article": "item_return",
  "Autre": "other",
};
const LEGACY_SOURCES: Record<string, Source> = {
  "Sécurité sociale": "social_security", "Mutuelle": "mutuelle", "Enseigne": "retailer", "Autre": "other",
};
const LEGACY_REFUND_MODES: Record<string, RefundMode> = {
  "Sur le moyen de paiement": "original_payment", "Avoir / bon d'achat": "store_credit", "Autre": "other",
};

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const str = (v: unknown): string => (v == null ? "" : String(v));
const date = cleanDate;
/** The date of an expense is needed: one beyond the limits becomes the nearest limit, and stays in sight. */
const claimDate = (v: unknown): string => cleanDate(v) || (isValidYmd(v) ? (v < MIN_DATE ? MIN_DATE : MAX_DATE) : "");
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** A timestamp a date can show (year 1 to 9999); anything else (a file made by hand or damaged) becomes 0. */
const MAX_TIME = 253_402_300_799_999;
const stamp = (v: unknown): number => { const n = num(v); return n >= 0 && n <= MAX_TIME ? n : 0; };
/** The same for what has a single time (a budget, a recurring expense, a deletion), brought back when it cannot be true. */
const lastChange = (v: unknown, now: number): number => settleTime(stamp(v), now);
/** Amounts in cents: never negative, and never beyond what the form accepts, or the expense could no longer be edited. */
const money = (n: number): number => Math.max(0, Math.min(MAX_TYPED, n));
function pick<T extends string>(v: unknown, allowed: readonly T[], legacy: Record<string, T>, fallback: T): T {
  const s = str(v);
  if ((allowed as readonly string[]).includes(s)) return s as T;
  // Own keys only: "constructor" or "toString" must not find the object's inherited functions.
  return Object.hasOwn(legacy, s) ? legacy[s]! : fallback;
}

/** Amounts: cents in the current format, euros in the prototype format. */
function amount(v: unknown, legacy: boolean): number {
  return money(legacy ? toCents(num(v)) : Math.round(num(v)));
}

const KNOWN_ITEM_FIELDS = new Set(["id", "source", "expected", "due", "received", "receivedDate", "writeOff", "refused", "refusedReason", "lastChase", "mod", "at"]);
const KNOWN_DOC_FIELDS = new Set(["id", "label", "sent", "sentDate", "mod", "at"]);
const KNOWN_FILE_FIELDS = new Set(["id", "name", "mime", "size", "addedAt", "docId", "mod"]);
function unknownOf(r: Raw, known: Set<string>): Raw {
  const extra: Raw = {};
  for (const [k, v] of Object.entries(r)) if (!known.has(k) && !UNSAFE_KEYS.has(k)) extra[k] = v;
  return extra;
}

/** Times by part (see stamps.ts); a part only a newer version knows is kept. */
function times(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj(raw))) if (!UNSAFE_KEYS.has(k) && stamp(v)) out[k] = stamp(v);
  return out;
}

export function normalizeItem(raw: unknown, legacy: boolean): Item {
  const r = obj(raw);
  const received = r.received == null || r.received === "" ? null : amount(r.received, legacy);
  return {
    ...(legacy ? {} : unknownOf(r, KNOWN_ITEM_FIELDS)),
    id: str(r.id) || newId(),
    source: pick(r.source, SOURCES, LEGACY_SOURCES, "other"),
    expected: amount(r.expected, legacy),
    due: date(r.due),
    received,
    receivedDate: date(r.receivedDate),
    writeOff: !!r.writeOff,
    refused: !!r.refused,
    refusedReason: str(r.refusedReason),
    lastChase: date(r.lastChase),
    ...(!legacy && stamp(r.mod) ? { mod: stamp(r.mod) } : {}),
    ...(!legacy && r.at ? { at: times(r.at) } : {}),
  };
}

/** Entries with an id, each id once, as many as the app itself could have made and more. */
function entries(raw: unknown[]): Raw[] {
  const seen = new Set<string>();
  return raw.map(obj).filter((r) => {
    const id = typeof r.id === "string" ? r.id : "";
    if (!id || id.length > 100 || UNSAFE_KEYS.has(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  }).slice(0, MAX_LIST);
}

function normalizeDocs(raw: unknown[]): DocEntry[] {
  return entries(raw).map((r) => ({
    ...unknownOf(r, KNOWN_DOC_FIELDS),
    id: str(r.id), label: cleanLabel(str(r.label)) || "?", sent: r.sent === true, sentDate: r.sent === true ? date(r.sentDate) : "",
    ...(stamp(r.mod) ? { mod: stamp(r.mod) } : {}),
    ...(r.at ? { at: times(r.at) } : {}),
  }));
}

function normalizeAttachments(raw: unknown[]): Attachment[] {
  return entries(raw).map((r) => ({
    ...unknownOf(r, KNOWN_FILE_FIELDS),
    id: str(r.id), name: cleanFileName(str(r.name)), mime: /^[a-z]+\/[a-z0-9.+-]{1,60}$/.test(str(r.mime)) ? str(r.mime) : "application/octet-stream",
    size: Math.max(0, Math.min(MAX_FILE_BYTES, Math.round(num(r.size)))), addedAt: stamp(r.addedAt), docId: str(r.docId),
    ...(stamp(r.mod) ? { mod: stamp(r.mod) } : {}),
  }));
}

/** Every field this version of the app knows on an expense (the rest is kept as it is, see `normalizeClaim`). */
const KNOWN_CLAIM_FIELDS = new Set([
  "id", "date", "label", "category", "store", "practitioner", "subcategory", "beneficiary", "project", "amount", "ref", "notes",
  "archived", "cancelled", "returnBy", "returnedDate", "tracking", "refundMode", "needsRequest", "claimBy", "sentDate", "log", "mod", "at", "items", "docs", "attachments",
]);
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Fields written by a NEWER version of the app (a window left open on an old version, a file from a newer one)
 * are carried along untouched, so saving here never wipes what this version does not understand.
 */
const unknownFields = (r: Raw): Raw => unknownOf(r, KNOWN_CLAIM_FIELDS);

export function normalizeClaim(raw: unknown, legacy: boolean, fallbackDate: string, now = Date.now()): Claim {
  const r = obj(raw);
  const log: JournalEntry[] = (Array.isArray(r.log) ? r.log : []).map((l) => ({ t: stamp(obj(l).t), text: str(obj(l).text) }));
  const c: Claim = {
    ...(legacy ? {} : unknownFields(r)),
    id: str(r.id) || newId(),
    date: claimDate(r.date) || fallbackDate,
    label: str(r.label),
    category: pick(legacy ? r.cat : r.category, CATEGORIES, LEGACY_CATEGORIES, "other"),
    store: str(r.store).trim(),
    practitioner: str(r.practitioner).trim(),
    subcategory: str(r.subcategory).trim(),
    beneficiary: str(r.beneficiary).trim(),
    project: str(r.project).trim(),
    amount: amount(r.amount, legacy),
    ref: str(r.ref),
    notes: str(r.notes),
    archived: !!r.archived,
    cancelled: legacy ? r.outcome === "annule" : !!r.cancelled,
    returnBy: date(r.returnBy),
    returnedDate: date(r.returnedDate),
    tracking: str(r.tracking),
    refundMode: pick(r.refundMode, REFUND_MODES, LEGACY_REFUND_MODES, "original_payment"),
    needsRequest: !!r.needsRequest,
    claimBy: date(r.claimBy),
    sentDate: date(r.sentDate),
    log,
    mod: stamp(r.mod),
    ...(!legacy && r.at ? { at: { ...times(r.at), seen: stamp(obj(r.at).seen) } } : {}),
    items: (Array.isArray(r.items) ? r.items : []).map((i) => normalizeItem(i, legacy)),
    // Absent when there never was any: such an expense is stored and compared exactly as before these fields existed.
    ...(!legacy && Array.isArray(r.docs) ? { docs: normalizeDocs(r.docs) } : {}),
    ...(!legacy && Array.isArray(r.attachments) ? { attachments: normalizeAttachments(r.attachments) } : {}),
  };
  return settleClaimTimes(c, now);
}

/**
 * Brings a record stored by any earlier version of the app up to the current shape
 * (missing fields get their defaults). Applied to everything read from storage, so
 * the rest of the app can rely on every field being there. `now`: when the reading takes place, the same for all that is
 * read together (see clock.ts).
 */
export function upgradeClaim(raw: unknown, now = Date.now()): Claim {
  return normalizeClaim(raw, false, today(), now);
}

/** The file was written by a newer version of the app: this one cannot read it without losing something. */
export class NewerFileError extends Error {
  override name = "NewerFileError";
}

/** The deletions recorded in a file or on the device. */
export function normalizeDeleted(raw: unknown, now = Date.now()): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj(raw))) if (!UNSAFE_KEYS.has(k) && stamp(v)) out[k] = lastChange(v, now);
  return out;
}

/** The expenses of a file with a date that is impossible (year 0026, 2206…): it is corrected or left out when read, someone should look. */
export function oddDates(raw: unknown): string[] {
  const odd = (v: unknown) => !!v && cleanDate(v) !== v;
  const claims = obj(raw).claims;
  return (Array.isArray(claims) ? claims : []).map(obj).filter((c) =>
    [c.date, c.returnBy, c.returnedDate, c.claimBy, c.sentDate].some(odd) ||
    (Array.isArray(c.items) ? c.items : []).map(obj).some((i) => [i.due, i.receivedDate, i.lastChase].some(odd)) ||
    (Array.isArray(c.docs) ? c.docs : []).map(obj).some((d) => odd(d.sentDate)),
  ).map((c) => str(c.label));
}

/** The latest version of the files, the highest this app reads. */
const LATEST_VERSION = 5;

/**
 * The version written in every file (backup, automatic copy, emergency copy), which is the oldest that can hold what is in it
 * without losing anything:
 * - 5 as soon as an expense, a recurring expense or a monthly budget is in a family added later (`fileVersion`, types.ts). An
 *   app that does not know the family would file the expense under "other" and drop the budget and the recurring expense, then
 *   give that back in its own exports.
 * - 4 as soon as an expense has documents or files, even all removed: an app that does not know them would join the journals of
 *   two copies but keep its own lists, and the next merge would take what it left out for something removed, and delete it.
 * - 3 otherwise: such files stay readable by every version.
 * An older app refuses a version it does not know, without touching anything. Given records as they are stored, whatever their shape.
 */
export function formatVersion(d: { claims: readonly object[]; budgets?: unknown; recurring?: unknown }): 3 | 4 | 5 {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(obj) : []);
  const later = GROUPS.filter((g) => FAMILIES[g].fileVersion === 5);
  const names: ReadonlySet<unknown> = new Set(later.flatMap(categoriesOf));
  if ([...list(d.claims), ...list(d.recurring)].some((x) => names.has(x.category))) return 5;
  if (list(d.budgets).some((b) => b.kind === "monthly" && (later as unknown[]).includes(b.scope))) return 5;
  return list(d.claims).some((c) => "docs" in c || "attachments" in c) ? 4 : 3;
}

/** Accepts the current formats (versions 3 to 5, read alike) and the prototype's (v1/v2). Throws if it is not a backup. */
export function readDoc(raw: unknown, fallbackDate: string, now = Date.now()): Doc {
  const r = obj(raw);
  if (!Array.isArray(r.claims)) throw new Error("Not a backup file: no expense list found");
  if (typeof r.version === "number" && r.version > LATEST_VERSION) throw new NewerFileError("This file comes from a newer version of the app");
  const legacy = !(typeof r.version === "number" && r.version >= 3);
  // Entries that are not expenses with an id are skipped: without an id they could not be
  // matched on a later import and would come back as duplicates.
  const valid = r.claims.filter((c) => c && typeof c === "object" && str((c as Raw).id).trim());
  return { version: 3, claims: valid.map((c) => normalizeClaim(c, legacy, fallbackDate, now)), budgets: normalizeBudgets(r.budgets, now), recurring: normalizeRecurring(r.recurring, now), deleted: normalizeDeleted(r.deleted, now) };
}

/** Budgets read from a file or from storage: anything that is not a valid limit is skipped. */
export function normalizeBudgets(raw: unknown, now = Date.now()): Budget[] {
  if (!Array.isArray(raw)) return [];
  const out: Budget[] = [];
  for (const b of raw) {
    const r = obj(b);
    const kind = r.kind === "monthly" || r.kind === "project" ? r.kind : null;
    const id = str(r.id).trim();
    const scope = str(r.scope).trim();
    const cents = Math.round(num(r.amount));
    if (!kind || !id || !scope || !(cents > 0) || cents > MAX_BUDGET) continue;
    if (kind === "monthly" && scope !== "all" && !(GROUPS as readonly string[]).includes(scope)) continue;
    out.push({ id, kind, scope, amount: cents, mod: lastChange(r.mod, now) });
  }
  return out;
}

/** Recurring expenses read from a file or from storage: anything unusable is skipped. */
export function normalizeRecurring(raw: unknown, now = Date.now()): Recurring[] {
  if (!Array.isArray(raw)) return [];
  const out: Recurring[] = [];
  for (const x of raw) {
    const r = obj(x);
    const id = str(r.id).trim();
    const label = str(r.label).trim();
    const category = (CATEGORIES as readonly string[]).includes(str(r.category)) && r.category !== SHOP_CATEGORY ? (r.category as Category) : null;
    const frequency = (FREQUENCIES as readonly string[]).includes(str(r.frequency)) ? (r.frequency as Frequency) : null;
    const amount = Math.round(num(r.amount));
    const start = str(r.start);
    const end = str(r.end);
    if (!id || !label || !category || !frequency || !(amount > 0) || amount > MAX_BUDGET || !isSupportedDate(start)) continue;
    out.push({
      id, label, category, frequency, amount, start, end: isSupportedDate(end) && end >= start ? end : "",
      from: isSupportedDate(str(r.from)) && str(r.from) > start ? str(r.from) : start,
      subcategory: str(r.subcategory).trim(), beneficiary: str(r.beneficiary).trim(), project: str(r.project).trim(),
      paused: r.paused === true, mod: lastChange(r.mod, now),
    });
  }
  return out;
}

/** A whole data set already in memory, whose times were read or recorded before the clock was put right (see openDoc.ts). The very same object when there is nothing to bring back. */
export function settleDoc(d: Doc, now: number): Doc {
  const each = <T>(list: T[], f: (x: T) => T): T[] => {
    const out = list.map(f);
    return out.some((x, k) => x !== list[k]) ? out : list;
  };
  const mod = <T extends { mod: number }>(x: T): T => {
    const t = settleTime(x.mod, now);
    return t === x.mod ? x : { ...x, mod: t };
  };
  const claims = each(d.claims, (c) => settleClaimTimes(c, now));
  const budgets = each(d.budgets ?? [], mod);
  const recurring = each(d.recurring ?? [], mod);
  const deletedWrong = Object.values(d.deleted).some((t) => settleTime(t, now) !== t);
  if (claims === d.claims && !deletedWrong && budgets === (d.budgets ?? budgets) && recurring === (d.recurring ?? recurring)) return d;
  return { ...d, claims, budgets, recurring, deleted: deletedWrong ? Object.fromEntries(Object.entries(d.deleted).map(([k, t]) => [k, settleTime(t, now)])) : d.deleted };
}

export function emptyDoc(): Doc {
  return { version: 3, claims: [], budgets: [], recurring: [], deleted: {} };
}

/** The most recent of two records; at the same instant, the same one on every device. */
const newest = <T extends { mod: number }>(a: T, b: T): T => (a.mod !== b.mod ? (a.mod > b.mod ? a : b) : sameContent(a, b) ? a : firstByContent(a, b));

/**
 * Deletions are kept for good: they are all that prevents an old backup from bringing back an expense that was deleted,
 * and the age of a deletion says nothing about the age of the backups lying around. They are small (about 60 bytes), so
 * only their number is limited. Beyond it the oldest go first, except those of a recurring expense that still exists: the
 * app would create these expenses again by itself, without any old backup.
 */
export const MAX_DELETIONS = 20_000;
export function capDeletions(deleted: Record<string, number>, recurring: Recurring[], max = MAX_DELETIONS): Record<string, number> {
  const all = Object.entries(deleted);
  if (all.length <= max) return deleted;
  const live = new Set(recurring.map((r) => r.id));
  const needed = (id: string) => live.has(recurringIdOf(id));
  return Object.fromEntries([...all.filter(([id]) => needed(id)), ...all.filter(([id]) => !needed(id)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))].slice(0, max));
}

/**
 * A later copy of an expense replaces the earlier one, and two copies changed separately are combined part by part
 * (see mergeClaims, and its limits); a deletion wins over any version older than it. The order of the two does not matter
 * (except the order of the list), and what did not change keeps the very same objects as in `a`.
 */
export function mergeDocs(a: Doc, b: Doc): Doc {
  const deleted: Record<string, number> = { ...a.deleted };
  for (const [k, v] of Object.entries(b.deleted)) deleted[k] = Math.max(deleted[k] ?? 0, v);
  const byId = new Map<string, Claim>();
  for (const c of [...a.claims, ...b.claims]) {
    const cur = byId.get(c.id);
    byId.set(c.id, cur ? mergeClaims(cur, c) : c);
  }
  const claims = [...byId.values()].filter((c) => !(deleted[c.id] && deleted[c.id]! > c.mod));
  const budgetById = new Map<string, Budget>();
  for (const x of [...(a.budgets ?? []), ...(b.budgets ?? [])]) {
    const cur = budgetById.get(x.id);
    budgetById.set(x.id, cur ? newest(cur, x) : x);
  }
  // One budget per family / campaign, even after merging two devices: the most recent wins (then the larger id, so every device agrees); the others are recorded as deleted.
  const byScope = new Map<string, Budget>();
  for (const x of [...budgetById.values()].filter((y) => !(deleted[y.id] && deleted[y.id]! > y.mod))) {
    const key = `${x.kind}:${x.kind === "project" ? normKey(x.scope) : x.scope}`;
    const cur = byScope.get(key);
    const loser = !cur ? undefined : x.mod > cur.mod || (x.mod === cur.mod && x.id > cur.id) ? cur : x;
    if (loser) deleted[loser.id] = Math.max(deleted[loser.id] ?? 0, loser.mod + 1);
    if (!cur || loser === cur) byScope.set(key, x);
  }
  const recurringById = new Map<string, Recurring>();
  for (const x of [...(a.recurring ?? []), ...(b.recurring ?? [])]) {
    const cur = recurringById.get(x.id);
    recurringById.set(x.id, cur ? newest(cur, x) : x);
  }
  const recurring = [...recurringById.values()].filter((x) => !(deleted[x.id] && deleted[x.id]! > x.mod));
  return { version: 3, claims, budgets: [...byScope.values()], recurring, deleted: capDeletions(deleted, recurring) };
}

const sameList = <T>(a: readonly T[] = [], b: readonly T[] = []) => a.length === b.length && a.every((x, k) => x === b[k]);

/** True when `b` holds nothing that `a` does not already have: merging it changes nothing. */
export function holdsAll(a: Doc, b: Doc): boolean {
  const m = mergeDocs(a, b);
  return sameList(a.claims, m.claims) && sameList(a.budgets, m.budgets) && sameList(a.recurring, m.recurring) && sameContent(a.deleted, m.deleted);
}

export interface ImportResult {
  doc: Doc;
  /** Expenses that did not exist here. */
  added: number;
  /** Existing expenses that take something from the file: a more recent version, or changes made separately. */
  updated: number;
  /** Existing expenses removed because the file records a later deletion. */
  removed: number;
  /** Budgets and recurring expenses added, changed or removed. */
  extras: number;
  /** Expenses where the same thing was changed on both sides: the latest change was kept, someone should look. */
  toCheck: Claim[];
}

/** How many records of a list were added, replaced or removed by a merge (which keeps the very same object when nothing changed). */
function changes<T extends { id: string }>(before: T[] = [], after: T[] = []): number {
  const old = new Map(before.map((x) => [x.id, x]));
  const kept = new Set(after.map((x) => x.id));
  return after.filter((x) => old.get(x.id) !== x).length + before.filter((x) => !kept.has(x.id)).length;
}

/** Merges a backup into the current data and counts what changed. */
export function importBackup(current: Doc, incoming: Doc): ImportResult {
  const doc = mergeDocs(current, incoming);
  const before = new Map(current.claims.map((c) => [c.id, c]));
  const after = new Set(doc.claims.map((c) => c.id));
  let added = 0, updated = 0;
  for (const c of doc.claims) {
    const prev = before.get(c.id);
    if (!prev) added++;
    else if (prev !== c) updated++;
  }
  const removed = current.claims.filter((c) => !after.has(c.id)).length;
  const toCheck = incoming.claims.filter((c) => after.has(c.id) && before.has(c.id) && needsCheck(before.get(c.id)!, c)).map((c) => doc.claims.find((x) => x.id === c.id)!);
  const extras = changes(current.budgets, doc.budgets) + changes(current.recurring, doc.recurring);
  return { doc, added, updated, removed, extras, toCheck };
}
