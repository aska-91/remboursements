import type { Doc } from "../domain/types";
import { emptyDoc, mergeDocs, settleDoc } from "../domain/data";
import { attachmentIds } from "../domain/documents";
import { ORPHAN_AGE, type FileStore, type Storage, type StoredFile } from "./Storage";

/** In-memory storage, for tests and as a fallback when IndexedDB is unavailable. */
export function memoryStorage(initial: Doc = emptyDoc()): Storage {
  let stored = structuredClone(initial);
  const kept = new Map<string, StoredFile>();
  const files: FileStore = {
    async put(f) { kept.set(f.id, f); },
    async get(id) { return kept.get(id); },
    async delete(id) { kept.delete(id); },
    async present(ids) { return new Set(ids.filter((id) => kept.has(id))); },
    async sweep(now) {
      const named = attachmentIds(stored.claims);
      const gone = [...kept.values()].filter((f) => !named.has(f.id) && now - f.at > ORPHAN_AGE);
      for (const f of gone) kept.delete(f.id);
      return gone.length;
    },
  };
  return {
    files,
    async load() {
      stored = settleDoc(stored, Date.now()); // kept, as on the device: read again later, the same times
      return structuredClone(stored);
    },
    async save(doc, now = Date.now()) {
      // Read as from the device: with the times that cannot be true brought back.
      const before = attachmentIds(stored.claims);
      stored = mergeDocs(settleDoc(stored, now), structuredClone(doc));
      const named = attachmentIds(stored.claims);
      for (const id of before) if (!named.has(id)) kept.delete(id);
      return structuredClone(stored);
    },
    async erase() {
      stored = emptyDoc();
      kept.clear();
    },
    onExternalChange() {
      return () => {};
    },
  };
}
