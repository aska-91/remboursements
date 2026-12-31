import type { Doc, Timestamp } from "../domain/types";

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
   * Deletes every expense and the deletion records. Settings kept by the app
   * (such as the flag that the prototype's data was already taken over) stay.
   */
  erase(): Promise<void>;
  /** Called when another window or tab saved or erased everything; returns an unsubscribe function. */
  onExternalChange(cb: (kind: "saved" | "erased") => void): () => void;
}
