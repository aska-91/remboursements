/**
 * The content of the attached files in a full backup, only when asked for: one more key at the root of the JSON,
 * `attachmentsBlobs`, from the id of a file to its type and its content in base64. A version of the app that does not know
 * this key reads the rest of the file as usual.
 */
import type { Attachment, Claim } from "../domain/types";
import { fromBase64, toBase64 } from "../domain/base64";
import { MAX_FILE_BYTES } from "../domain/documents";
import { allowedType, looksLike } from "../domain/fileTypes";
import type { FileStore } from "../storage/Storage";

const KEY = "attachmentsBlobs";
/** All the files of one backup. Beyond, a phone could not read it back, so it is not made either. */
export const MAX_BACKUP_FILES = 150 * 1024 * 1024;
/** The largest backup read: the files above in base64, and the expenses. */
export const MAX_IMPORT_BYTES = 240 * 1024 * 1024;

/** How large the files will be in the backup. */
export const weightInBackup = (bytes: number): number => Math.ceil(bytes / 3) * 4;

export interface BackupWithFiles {
  parts: Blob[];
  included: number;
  /** Files described here whose content is on another device. */
  missing: number;
}

/** A backup (text made by `buildBackup`) with the files added. In pieces, so that it never is one huge text in memory. */
export async function addFiles(backup: string, claims: readonly Claim[], files: FileStore): Promise<BackupWithFiles> {
  const end = backup.lastIndexOf("}");
  const parts = [new Blob([backup.slice(0, end), `,"${KEY}":{`])];
  let included = 0, missing = 0;
  for (const { id } of uniqueFiles(claims).values()) {
    const f = await files.get(id);
    if (!f) { missing++; continue; }
    parts.push(new Blob([included ? "," : "", `${JSON.stringify(id)}:{"mime":${JSON.stringify(f.mime)},"data":"`, toBase64(new Uint8Array(f.bytes)), '"}']));
    included++;
  }
  parts.push(new Blob(["}", backup.slice(end)]));
  return { parts, included, missing };
}

const uniqueFiles = (claims: readonly Claim[]) => new Map(claims.flatMap((c) => c.attachments ?? []).map((a) => [a.id, a]));

/** Takes the files out of the text of a backup: what remains is an ordinary one. Anything that is not JSON is given back as it is. */
export function splitFiles(text: string): { text: string; files: Record<string, unknown> | null } {
  if (!text.includes(`"${KEY}"`)) return { text, files: null };
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.hasOwn(raw, KEY)) return { text, files: null };
    const { [KEY]: files, ...rest } = raw;
    return { text: JSON.stringify(rest), files: files && typeof files === "object" && !Array.isArray(files) ? (files as Record<string, unknown>) : {} };
  } catch {
    return { text, files: null };
  }
}

/** The content of one file of a backup, or null when it is not what its description says: type, size and first bytes. */
export function readFile(files: Record<string, unknown>, a: Attachment): ArrayBuffer | null {
  if (!Object.hasOwn(files, a.id)) return null;
  const f = files[a.id] as { mime?: unknown; data?: unknown } | null;
  if (!f || typeof f !== "object" || f.mime !== a.mime || !allowedType(a.mime) || typeof f.data !== "string") return null;
  if (!a.size || f.data.length !== weightInBackup(a.size) || a.size > MAX_FILE_BYTES) return null; // before decoding anything
  try {
    const bytes = fromBase64(f.data);
    return bytes.byteLength === a.size && looksLike(a.mime, new Uint8Array(bytes)) ? bytes : null;
  } catch {
    return null;
  }
}

export interface RestoredFiles {
  added: number;
  /** In the backup, but damaged or not what their description says. */
  refused: number;
  /** Not stored for lack of space. */
  full: number;
}

/**
 * Stores the files of a backup that the expenses kept here name and that this device does not have. A file whose expense was
 * deleted, or from which it was removed, is not named any more: it does not come back.
 */
export async function restoreFiles(files: Record<string, unknown>, claims: readonly Claim[], store: FileStore, now: number): Promise<RestoredFiles> {
  const named = [...uniqueFiles(claims).values()].filter((a) => Object.hasOwn(files, a.id));
  const here = await store.present(named.map((a) => a.id));
  const out: RestoredFiles = { added: 0, refused: 0, full: 0 };
  for (const a of named) {
    if (here.has(a.id)) continue;
    const bytes = readFile(files, a);
    if (!bytes) { out.refused++; continue; }
    try {
      await store.put({ id: a.id, mime: a.mime, bytes, at: now });
      out.added++;
    } catch {
      out.full++; // the others may be smaller, and still fit
    }
  }
  return out;
}
