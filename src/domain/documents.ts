/**
 * The optional documents of an expense: a checklist (care sheet, invoice…) and files (photos, PDFs). Nothing here ever
 * counts anywhere else: no status, alert, reminder, total or right to archive looks at them.
 *
 * Only the description of a file is part of the expense; its bytes are kept apart (see storage/Storage.ts), and never
 * travel with merges, with the automatic copy or with an ordinary backup.
 */
import type { Attachment, Category, Claim, DocEntry, Timestamp, Ymd } from "./types";
import { groupOf, SHOP_CATEGORY } from "./types";
import { journal } from "./messages";
import { commit } from "./stamps";

/** A file as kept (and a PDF as chosen): 10 MB. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** A photo as chosen: it is made much smaller before it is kept. */
export const MAX_PHOTO_BYTES = 40 * 1024 * 1024;
/** Always left free on the device for the expenses themselves: a file must never be what prevents one from being saved. */
export const FREE_RESERVE = 5 * 1024 * 1024;
/** Checklist entries of one expense; the same number of files. */
export const MAX_DOCS = 50;
/** Entries read from a file or from the device: more than two merged copies could hold. */
export const MAX_LIST = 500;
export const MAX_LABEL = 80;
const MAX_NAME = 120;

/** On one line, without the characters that are not seen and could make a text read as something else. */
const visible = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/ {2,}/g, " ").trim();
/** Cut without leaving half a character (an emoji) at the end. */
const cut = (s: string, max: number) => s.slice(0, max).replace(/[\ud800-\udbff]$/, "").trim();
export const cleanLabel = (s: string): string => cut(visible(s), MAX_LABEL);

/** A name that any system accepts for a download: no folder, its extension kept. */
export function cleanFileName(s: string): string {
  const name = visible(s.replace(/[\\/:*?"<>|]/g, "_")).replace(/^\.+/, "");
  if (name.length <= MAX_NAME) return name || "file";
  const ext = /\.[A-Za-z0-9]{1,5}$/.exec(name)?.[0] ?? "";
  return cut(name, MAX_NAME - ext.length) + ext;
}

/** Which ready-made names are offered. They are only offered: nothing is ever added by itself. */
export function suggestionKind(category: Category): "health" | "returns" | "others" {
  return category === SHOP_CATEGORY ? "returns" : groupOf(category) === "health" ? "health" : "others";
}

/** What another window may just have removed is undefined: the action then does nothing. */
const find = <T extends { id: string }>(list: T[] | undefined, id: string): T | undefined => list?.find((x) => x.id === id);
const change = <T extends { id: string }>(list: T[] | undefined, id: string, f: (x: T) => T) => (list ?? []).map((x) => (x.id === id ? f(x) : x));

// ---------- checklist ----------

export function addDoc(c: Claim, label: string, now: Timestamp): Claim {
  const text = cleanLabel(label);
  if (!text) throw new Error("A name is required");
  if ((c.docs?.length ?? 0) >= MAX_DOCS) throw new Error("Too many documents");
  const entry: DocEntry = { id: crypto.randomUUID(), label: text, sent: false, sentDate: "" };
  return commit(c, { ...c, docs: [...(c.docs ?? []), entry] }, journal.docAdded(text), now);
}

export function renameDoc(c: Claim, id: string, label: string, now: Timestamp): Claim {
  const text = cleanLabel(label);
  if (!text) throw new Error("A name is required");
  const old = find(c.docs, id);
  if (!old || old.label === text) return c;
  return commit(c, { ...c, docs: change(c.docs, id, (d) => ({ ...d, label: text })) }, journal.docRenamed(old.label, text), now);
}

/** The files filed under it stay, filed under nothing. */
export function removeDoc(c: Claim, id: string, now: Timestamp): Claim {
  const old = find(c.docs, id);
  if (!old) return c;
  return commit(c, { ...c, docs: c.docs!.filter((d) => d.id !== id) }, journal.docRemoved(old.label), now);
}

export function setDocSent(c: Claim, id: string, sent: boolean, date: Ymd, now: Timestamp): Claim {
  const old = find(c.docs, id);
  if (!old || old.sent === sent) return c;
  return commit(c, { ...c, docs: change(c.docs, id, (d) => ({ ...d, sent, sentDate: sent ? date : "" })) }, sent ? journal.docSent(old.label, date) : journal.docUnsent(old.label), now);
}

// ---------- files ----------

export function addAttachment(c: Claim, f: Pick<Attachment, "id" | "name" | "mime" | "size"> & { docId?: string }, now: Timestamp): Claim {
  if ((c.attachments?.length ?? 0) >= MAX_DOCS) throw new Error("Too many files");
  const name = cleanFileName(f.name);
  const entry: Attachment = { id: f.id, name, mime: f.mime, size: f.size, addedAt: now, docId: f.docId ?? "" };
  return commit(c, { ...c, attachments: [...(c.attachments ?? []), entry] }, journal.fileAdded(name), now);
}

export function removeAttachment(c: Claim, id: string, now: Timestamp): Claim {
  const old = find(c.attachments, id);
  if (!old) return c;
  return commit(c, { ...c, attachments: c.attachments!.filter((f) => f.id !== id) }, journal.fileRemoved(old.name), now);
}

/** Files it under a checklist entry, or under none (""). */
export function linkAttachment(c: Claim, id: string, docId: string, now: Timestamp): Claim {
  const old = find(c.attachments, id);
  const label = docId ? find(c.docs, docId)?.label : "";
  if (!old || label === undefined || old.docId === docId) return c;
  return commit(c, { ...c, attachments: change(c.attachments, id, (f) => ({ ...f, docId })) }, journal.fileLinked(old.name, label), now);
}

// ---------- what is counted ----------

/** For the badge of the card and the exports. */
export function docCounts(c: Claim): { docs: number; sent: number; files: number } {
  return { docs: c.docs?.length ?? 0, sent: c.docs?.filter((d) => d.sent).length ?? 0, files: c.attachments?.length ?? 0 };
}

/** The ids of every file some expense has. Takes records of any shape (what is on the device, before it is read). */
export function attachmentIds(claims: readonly { attachments?: unknown }[]): Set<string> {
  const ids = new Set<string>();
  for (const c of claims) if (Array.isArray(c?.attachments)) for (const f of c.attachments) if (typeof f?.id === "string") ids.add(f.id);
  return ids;
}

/** Number and weight of all the files. */
export function filesTotal(claims: readonly Claim[]): { count: number; bytes: number } {
  const sizes = new Map(claims.flatMap((c) => (c.attachments ?? []).map((f) => [f.id, f.size] as const)));
  return { count: sizes.size, bytes: [...sizes.values()].reduce((s, n) => s + n, 0) };
}
