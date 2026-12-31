/**
 * Keeps a copy of the data in a file chosen by the user (File System Access API,
 * Chrome and Edge on a computer). IndexedDB stays the main storage; after every
 * change the whole data set is written to the file, so it is always up to date
 * and survives clearing the browser's data.
 */
import type { Doc } from "../domain/types";

/** The parts of FileSystemFileHandle we use (lets tests pass a fake). */
export interface FileHandleLike {
  readonly name: string;
  getFile(): Promise<{ text(): Promise<string> }>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
  queryPermission?(opts: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(opts: { mode: "readwrite" }): Promise<PermissionState>;
}

/** Where the chosen file handle is remembered between visits (IndexedDB). */
export interface HandleStore {
  get(): Promise<FileHandleLike | undefined>;
  set(handle: FileHandleLike | undefined): Promise<void>;
}

export type MirrorStatus =
  | { state: "off" }
  | { state: "active"; fileName: string; lastSaved?: number }
  /** The browser needs the user's permission again (usually after a restart). */
  | { state: "paused"; fileName: string }
  | { state: "error"; fileName: string };

const RW = { mode: "readwrite" } as const;

/** How long `flush` waits for the file. */
export const FLUSH_MS = 2500;

async function hasPermission(h: FileHandleLike): Promise<boolean> {
  if (!h.queryPermission) return true;
  return (await h.queryPermission(RW)) === "granted";
}

export class FileMirror {
  private handle: FileHandleLike | undefined;
  private current: MirrorStatus = { state: "off" };
  private listeners = new Set<(s: MirrorStatus) => void>();
  private pending: Doc | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing: Promise<void> = Promise.resolve();
  private ready = false;
  private absorbListeners = new Set<(d: Doc) => void>();
  private absorbed: Doc | undefined;

  constructor(
    private store: HandleStore,
    private serialize: (doc: Doc) => string,
    private delayMs = 800,
    private now: () => number = Date.now,
    /**
     * Reads what the linked file already holds into the app's data and returns the merged result.
     * Throws if the file is not a usable backup. Without it, the file is simply overwritten.
     */
    private absorb?: (text: string) => Promise<Doc>,
  ) {}

  get status(): MirrorStatus {
    return this.current;
  }

  /** False until `init` has found out whether a file is linked (the status is "off" until then). */
  get initialized(): boolean {
    return this.ready;
  }

  subscribe(cb: (s: MirrorStatus) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /**
   * Called with the merged data each time the linked file has been read into the app's data, so that an open
   * window can show what another computer added. What was read before anyone listened is given at once.
   */
  onAbsorbed(cb: (d: Doc) => void): () => void {
    this.absorbListeners.add(cb);
    if (this.absorbed) cb(this.absorbed);
    this.absorbed = undefined;
    return () => this.absorbListeners.delete(cb);
  }

  private set(s: MirrorStatus) {
    this.current = s;
    for (const cb of this.listeners) cb(s);
  }

  /**
   * Reads the linked file before it is written over: another computer sharing the file (a cloud folder)
   * may have added expenses since this one last wrote it. Returns what to write (`doc` for an empty file), or
   * undefined when the file cannot be read or understood, in which case it is left exactly as it is and the status is "error".
   */
  private async reconcile<T extends Doc | null>(h: FileHandleLike, doc: T): Promise<Doc | T | undefined> {
    if (!this.absorb) return doc;
    let text: string;
    try {
      text = await (await h.getFile()).text();
    } catch {
      this.setFor(h, { state: "error", fileName: h.name });
      return undefined;
    }
    if (this.handle !== h) return undefined; // unlinked while a slow drive was being read: nothing more to do with this file
    if (!text.trim()) return doc; // a new, empty file
    try {
      const merged = await this.absorb(text);
      if (this.absorbListeners.size) for (const cb of this.absorbListeners) cb(merged);
      else this.absorbed = merged;
      return merged;
    } catch {
      this.setFor(h, { state: "error", fileName: h.name });
      return undefined;
    }
  }

  /** The status of `h`, unless another file (or none) was linked meanwhile. */
  private setFor(h: FileHandleLike, s: MirrorStatus) {
    if (this.handle === h) this.set(s);
  }

  /** The file has been read: writes the merged data, then what was changed while it was being read. */
  private async startWriting(h: FileHandleLike, merged: Doc | null, waiting: Doc | undefined): Promise<void> {
    const newer = this.pending !== waiting ? this.pending : undefined;
    this.pending = undefined;
    this.setFor(h, { state: "active", fileName: h.name });
    if (merged) await this.writeNow(merged, true);
    if (newer && !this.pending) this.schedule(newer);
  }

  /** On startup: picks up the remembered file, merges what it holds, then brings it up to date. */
  async init(doc: Doc): Promise<void> {
    try {
      this.handle = await this.store.get();
      if (!this.handle) return this.set({ state: "off" });
      if (await hasPermission(this.handle)) {
        // Active only once the file has been read: until then nothing may write to it.
        const waiting = this.pending;
        const merged = await this.reconcile(this.handle, doc);
        if (merged) await this.startWriting(this.handle, merged, waiting);
        else this.pending ??= doc; // the file is in error: nothing is written until it is chosen again
      } else {
        this.pending ??= doc;
        this.set({ state: "paused", fileName: this.handle.name });
      }
    } catch {
      // The link or the file cannot be used right now (offline drive, moved file): say so, leave the file alone.
      if (this.handle) this.set({ state: "error", fileName: this.handle.name });
    } finally {
      this.ready = true;
      this.set({ ...this.current }); // tell the listeners: the real status is known now
    }
  }

  /**
   * Starts mirroring to `handle`. Returns the file's previous text so the caller
   * can merge a backup it already contains; the file is written by the next `schedule`.
   */
  async enable(handle: FileHandleLike): Promise<string> {
    let previous = "";
    try {
      previous = await (await handle.getFile()).text();
    } catch {
      // new or unreadable file: nothing to merge
    }
    await this.store.set(handle);
    // An older document waiting for the previous file must not be written to this one: the caller schedules the right one.
    clearTimeout(this.timer);
    this.pending = undefined;
    this.handle = handle;
    this.set({ state: "active", fileName: handle.name });
    return previous;
  }

  /**
   * Asks the browser for permission again (must be called from a click), merges what the file holds and
   * writes. Active only once the file has been read: a file that cannot be is an error, never "active".
   */
  async resume(): Promise<void> {
    const h = this.handle;
    if (!h) return;
    let state: PermissionState;
    try {
      state = h.requestPermission ? await h.requestPermission(RW) : "granted";
    } catch {
      return; // no answer from the browser: still paused
    }
    if (state !== "granted") return;
    // Still paused while the file is read, so that no write can slip in before the merge.
    const waiting = this.pending;
    const merged = await this.reconcile(h, waiting ?? null);
    if (merged !== undefined) await this.startWriting(h, merged, waiting);
  }

  async disable(): Promise<void> {
    clearTimeout(this.timer);
    this.handle = undefined;
    this.pending = undefined;
    await this.store.set(undefined);
    this.set({ state: "off" });
  }

  /** Called after every save: writes the file shortly after the last change. */
  schedule(doc: Doc): void {
    this.pending = doc;
    if (this.current.state !== "active") return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.writeNow(doc), this.delayMs);
  }

  /**
   * Writes now (also used in tests and before closing), without waiting more than `maxMs`: a cloud drive that
   * does not answer must not keep the app from locking or stopping. Returns false when it was not finished.
   */
  async flush(maxMs = FLUSH_MS): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.pending && this.current.state === "active") void this.writeNow(this.pending);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<boolean>((r) => { timer = setTimeout(() => r(false), maxMs); });
    const done = await Promise.race([this.writing.then(() => true), late]);
    clearTimeout(timer);
    return done;
  }

  private writeNow(doc: Doc, reconciled = false): Promise<void> {
    const h = this.handle;
    if (!h) return Promise.resolve();
    // One write at a time, in order.
    const original = doc;
    this.writing = this.writing.then(async () => {
      try {
        // Another computer may have written the file since we last did: read it and keep what it added.
        if (!reconciled) {
          const merged = await this.reconcile(h, doc);
          if (!merged) return;
          doc = merged;
        }
        const w = await h.createWritable();
        await w.write(this.serialize(doc));
        await w.close();
        if (this.pending === original) this.pending = undefined;
        this.setFor(h, { state: "active", fileName: h.name, lastSaved: this.now() });
      } catch (e) {
        // Permission withdrawn: ask again. Anything else (disk full, file moved…): show an error.
        const denied = e instanceof DOMException && e.name === "NotAllowedError";
        if (this.handle === h) this.pending ??= original;
        this.setFor(h, denied ? { state: "paused", fileName: h.name } : { state: "error", fileName: h.name });
      }
    });
    return this.writing;
  }
}

/** True in browsers that let a page write to a file the user picked (Chrome, Edge on a computer). */
export function fileSaveSupported(): boolean {
  return typeof window !== "undefined" && "showSaveFilePicker" in window;
}
