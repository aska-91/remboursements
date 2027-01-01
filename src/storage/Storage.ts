import type { Doc, Timestamp } from "../domain/types";

/** The content of a file attached to an expense, kept apart from the expense (which only has its description, see `Attachment`). */
export interface StoredFile {
  /** The id of its `Attachment`. */
  id: string;
  mime: string;
  bytes: ArrayBuffer;
  /** When it was stored: a file is stored just before the expense that names it, and must not look abandoned meanwhile. */
  at: Timestamp;
}

/** Nothing here is read with the expenses: only when a file is shown or exported. */
export interface FileStore {
  /** Fails (with a QuotaExceededError when the device is full) without leaving anything behind. */
  put(f: StoredFile): Promise<void>;
  get(id: string): Promise<StoredFile | undefined>;
  delete(id: string): Promise<void>;
  /** Which of these files are on this device (their content is not read). */
  present(ids: string[]): Promise<Set<string>>;
  /** Removes the files that no expense names any more and that are more than a day old. */
  sweep(now: Timestamp): Promise<number>;
}
/** A file without an expense is left alone for this long: another window may be about to save the expense. */
export const ORPHAN_AGE = 86_400_000;

/**
 * Where the data lives. The app only talks to this interface, so the
 * IndexedDB implementation can later be replaced or wrapped (e.g. sync
 * between devices) without touching the rest of the code.
 */
export interface Storage {
  /** Everything currently stored (an empty doc the first time). */
  load(): Promise<Doc>;
  /**
   * Saves `doc` merged with what is already stored, and returns the result.
   * Merging (newest version of each expense wins, deletions tracked) means
   * two open windows never erase each other's changes.
   * `now`: the instant `doc` was changed, from which times that cannot be true are judged on the device too (see openDoc.ts).
   */
  save(doc: Doc, now?: Timestamp): Promise<Doc>;
  /**
   * The content of the attached files. `save` also deletes, in the same step, the content of every file that no expense
   * names any more (removed, or its expense deleted, here or by a merge), and `erase` deletes them all.
   */
  files: FileStore;
  /**
   * Deletes every expense, every attached file and the deletion records. Settings kept by the app
   * (such as the flag that the prototype's data was already taken over) stay.
   */
  erase(): Promise<void>;
  /** Called when another window or tab saved or erased everything; returns an unsubscribe function. */
  onExternalChange(cb: (kind: "saved" | "erased") => void): () => void;
}
