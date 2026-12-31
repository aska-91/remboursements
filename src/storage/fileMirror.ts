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
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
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
  /** Linked, but nothing has been written completely yet: the file is not a copy of the data. */
  | { state: "starting"; fileName: string }
  /** The last write was completed, at `lastSaved`. */
  | { state: "active"; fileName: string; lastSaved: number }
  /** The browser needs the user's permission again (usually after a restart). */
  | { state: "paused"; fileName: string }
  /** `newer`: the file was written by a newer version of the app, which this one must not overwrite. */
  | { state: "error"; fileName: string; newer?: boolean };

const RW = { mode: "readwrite" } as const;

/** How long `flush` waits for the file. */
export const FLUSH_MS = 2500;
/** How long one step on the file (read, open, write, close) may take before the file is reported in error (it goes on meanwhile). */
export const STEP_MS = 3000;

/** Rejects when `p` has not settled after `ms`. */
export async function withTimeout<T>(p: Promise<T>, ms = STEP_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("The file does not answer")), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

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
  /** Changes each time a file is linked or unlinked: work started for an earlier link stops at its next step. */
  private link = 0;
  /** The last data meant for the linked file, to put it back if a late write to the same file, started before it was linked again, replaces it. */
  private latest: Doc | undefined;
  private waiting = new Set<() => void>();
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
    private stepMs = STEP_MS,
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

  /** The file may be written: it is linked, and neither paused nor in error. */
  private get writable(): boolean {
    return this.current.state === "active" || this.current.state === "starting";
  }

  /**
   * One step on the file. After `stepMs` without an answer the file is reported in error, but the step is not given up:
   * a drive that was only slow (a cloud file being downloaded) goes on where it was once it answers, and the end of the
   * write says it is active again. So nothing is ever tried again in a loop, and one that never answers stays in error.
   */
  private async step<T>(p: Promise<T>): Promise<T> {
    const link = this.link;
    const slow = setTimeout(() => {
      if (link !== this.link || !this.handle) return;
      this.ready = true;
      this.set({ state: "error", fileName: this.handle.name });
      this.noAnswer();
    }, this.stepMs);
    try {
      return await p;
    } finally {
      clearTimeout(slow);
    }
  }

  /** Waits for `work`, but not past the moment the file is reported as not answering: the work then goes on by itself. */
  private async untilNoAnswer(work: Promise<void>): Promise<void> {
    let stop!: () => void;
    const late = new Promise<void>((r) => { stop = r; });
    this.waiting.add(stop);
    try {
      await Promise.race([work, late]);
    } finally {
      this.waiting.delete(stop);
    }
  }
  private noAnswer() {
    for (const stop of this.waiting) stop();
  }

  /** Another file, or none, is linked from now on: what was going on with the previous one no longer counts. */
  private relink(handle: FileHandleLike | undefined) {
    this.link++;
    clearTimeout(this.timer);
    this.handle = handle;
    this.pending = undefined;
    this.latest = undefined;
    this.writing = Promise.resolve();
    this.noAnswer(); // nobody waits for the previous file any more
  }

  /** A write started before the current link has just replaced the file: if it is the same file, its older content must not stay. */
  private replacedLate(h: FileHandleLike) {
    if (!this.latest || this.handle?.name !== h.name) return;
    if (this.writable) void this.writeNow(this.pending ?? this.latest); // reads what was put there, merges and writes again
    else this.pending ??= this.latest;
  }

  /**
   * Reads the linked file before it is written over: another computer sharing the file (a cloud folder)
   * may have added expenses since this one last wrote it. Returns what to write (`doc` for an empty file), or
   * undefined when the file cannot be read or understood, in which case it is left exactly as it is and the status is "error".
   */
  private async reconcile<T extends Doc | null>(h: FileHandleLike, doc: T): Promise<Doc | T | undefined> {
    if (!this.absorb) return doc;
    const link = this.link;
    let text: string;
    try {
      text = await this.step(h.getFile().then((f) => f.text()));
    } catch {
      if (this.link === link) this.set({ state: "error", fileName: h.name });
      return undefined;
    }
    if (this.link !== link) return undefined; // unlinked while a slow drive was being read: nothing more to do with this file
    if (!text.trim()) return doc; // a new, empty file
    try {
      const merged = await this.absorb(text);
      if (this.absorbListeners.size) for (const cb of this.absorbListeners) cb(merged);
      else this.absorbed = merged;
      return this.link === link ? merged : undefined;
    } catch (e) {
      const newer = (e as Error | null)?.name === "NewerFileError";
      if (this.link === link) this.set({ state: "error", fileName: h.name, ...(newer ? { newer } : {}) });
      return undefined;
    }
  }

  /** The file has been read: writes the merged data, then what was changed while it was being read. */
  private async startWriting(h: FileHandleLike, merged: Doc | null, waiting: Doc | undefined): Promise<void> {
    const newer = this.pending !== waiting ? this.pending : undefined;
    this.pending = undefined;
    this.set({ state: "starting", fileName: h.name });
    if (merged) await this.writeNow(merged, true);
    if (newer && !this.pending) this.schedule(newer);
  }

  /**
   * On startup: picks up the remembered file, merges what it holds, then brings it up to date. A file that does not
   * answer does not hold the start: the rest is done when it does.
   */
  init(doc: Doc): Promise<void> {
    return this.untilNoAnswer(this.start(doc));
  }

  private async start(doc: Doc): Promise<void> {
    const link = this.link;
    try {
      const handle = await this.store.get();
      if (this.link !== link) return; // a file was chosen meanwhile
      this.handle = handle;
      if (!this.handle) return this.set({ state: "off" });
      if (await hasPermission(this.handle)) {
        // Active only once the file has been read: until then nothing may write to it.
        const waiting = this.pending;
        const merged = await this.reconcile(this.handle, doc);
        if (this.link !== link) return;
        if (merged) await this.startWriting(this.handle, merged, waiting);
        else this.pending ??= doc; // the file is in error: nothing is written until it is chosen again
      } else {
        this.pending ??= doc;
        this.set({ state: "paused", fileName: this.handle.name });
      }
    } catch {
      // The link or the file cannot be used right now (offline drive, moved file): say so, leave the file alone.
      if (this.link === link && this.handle) this.set({ state: "error", fileName: this.handle.name });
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
      previous = await withTimeout(handle.getFile().then((f) => f.text()), this.stepMs);
    } catch {
      // new or unreadable file: nothing to merge (it is read again before it is written)
    }
    await this.store.set(handle);
    // An older document waiting for the previous file must not be written to this one: the caller schedules the right one.
    this.relink(handle);
    this.set({ state: "starting", fileName: handle.name });
    return previous;
  }

  /**
   * Asks the browser for permission again (must be called from a click), merges what the file holds and
   * writes. Active only once the file has been read: a file that cannot be is an error, never "active".
   */
  async resume(): Promise<void> {
    const h = this.handle;
    const link = this.link;
    if (!h) return;
    let state: PermissionState;
    try {
      state = h.requestPermission ? await h.requestPermission(RW) : "granted";
    } catch {
      return; // no answer from the browser: still paused
    }
    if (state !== "granted" || this.link !== link) return;
    // Still paused while the file is read, so that no write can slip in before the merge.
    const waiting = this.pending;
    await this.untilNoAnswer(this.reconcile(h, waiting ?? null).then(async (merged) => {
      if (merged !== undefined && this.link === link) await this.startWriting(h, merged, waiting);
    }));
  }

  async disable(): Promise<void> {
    this.relink(undefined);
    await this.store.set(undefined);
    this.set({ state: "off" });
  }

  /** Called after every save: writes the file shortly after the last change. */
  schedule(doc: Doc): void {
    this.pending = doc;
    this.latest = doc;
    if (!this.writable) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.writeNow(doc), this.delayMs);
  }

  /**
   * Writes now (also used in tests and before closing), without waiting more than `maxMs`: a cloud drive that
   * does not answer must not keep the app from locking or stopping. What changed during a write is written as well.
   * Returns false when the file does not hold the latest data in the end (not finished, in error or paused).
   */
  async flush(maxMs = FLUSH_MS): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<boolean>((r) => { timer = setTimeout(() => r(false), maxMs); });
    try {
      for (;;) {
        clearTimeout(this.timer);
        if (this.pending && this.writable) void this.writeNow(this.pending);
        if (!(await Promise.race([this.writing.then(() => true), late]))) return false;
        if (!this.pending || !this.handle) return true;
        if (!this.writable) return false;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private writeNow(doc: Doc, reconciled = false): Promise<void> {
    const h = this.handle;
    if (!h) return Promise.resolve();
    const link = this.link;
    const current = () => this.link === link;
    // One write at a time, in order.
    const original = doc;
    this.latest = doc;
    this.writing = this.writing.then(async () => {
      if (!current()) return;
      let w: Awaited<ReturnType<FileHandleLike["createWritable"]>> | undefined;
      try {
        // Another computer may have written the file since we last did: read it and keep what it added.
        if (!reconciled) {
          const merged = await this.reconcile(h, doc);
          if (!merged) return;
          doc = merged;
        }
        // Nothing reaches the file before `close`: a write given up or overtaken is dropped.
        const out = w = await this.step(h.createWritable());
        if (current()) await this.step(out.write(this.serialize(doc)));
        if (!current()) return void out.abort?.().catch(() => undefined);
        // Closing can no longer be stopped: if another link is made meanwhile, it is told when the file is replaced.
        await this.step(out.close());
        if (!current()) return this.replacedLate(h);
        const wasLate = !this.writable;
        if (this.pending === original) this.pending = undefined;
        this.set({ state: "active", fileName: h.name, lastSaved: this.now() });
        if (wasLate && this.pending) this.schedule(this.pending); // what was changed while waiting
      } catch (e) {
        void w?.abort?.().catch(() => undefined);
        if (!current()) return;
        // Permission withdrawn: ask again. Anything else (disk full, file moved, no answer…): show an error.
        const denied = e instanceof DOMException && e.name === "NotAllowedError";
        this.pending ??= original;
        this.set(denied ? { state: "paused", fileName: h.name } : { state: "error", fileName: h.name });
      }
    });
    return this.writing;
  }
}

/** True in browsers that let a page write to a file the user picked (Chrome, Edge on a computer). */
export function fileSaveSupported(): boolean {
  return typeof window !== "undefined" && "showSaveFilePicker" in window;
}
