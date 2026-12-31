import type { Doc } from "../domain/types";
import { emptyDoc, mergeDocs, settleDoc } from "../domain/data";
import type { Storage } from "./Storage";

/** In-memory storage, for tests and as a fallback when IndexedDB is unavailable. */
export function memoryStorage(initial: Doc = emptyDoc()): Storage {
  let stored = structuredClone(initial);
  return {
    async load() {
      stored = settleDoc(stored, Date.now()); // kept, as on the device: read again later, the same times
      return structuredClone(stored);
    },
    async save(doc, now = Date.now()) {
      // Read as from the device: with the times that cannot be true brought back.
      stored = mergeDocs(settleDoc(stored, now), structuredClone(doc));
      return structuredClone(stored);
    },
    async erase() {
      stored = emptyDoc();
    },
    onExternalChange() {
      return () => {};
    },
  };
}
