import type { Doc } from "../domain/types";
import { readDoc } from "../domain/data";
import { today } from "../domain/dates";
import type { Storage } from "./Storage";
import { getMeta, indexedDbStorage, NewerDatabaseError, openDatabase, seedOnce, setMeta, type Db } from "./indexedDb";
import { memoryStorage } from "./memory";
import { FileMirror, type FileHandleLike, type HandleStore } from "./fileMirror";
import { buildBackup, isDemoBackup, parseBackup } from "../export/json";
import { holdsFiles } from "../export/attachments";
import { buildDemoDoc } from "../demo/demoData";
import { demoFiles } from "../demo/demoFiles";
import { clockProblem } from "../domain/clock";
import { DEMO_DB } from "../demo/mode";

/** Keys the single-file prototype used in localStorage. */
export const PROTOTYPE_KEYS = ["remboursements-v2", "remboursements-v1"];
const MIGRATED_FLAG = "prototypeMigrated";

export interface OpenedStorage {
  storage: Storage;
  doc: Doc;
  /** False when IndexedDB is unavailable (e.g. some private windows): data will not survive a reload. */
  persistent: boolean;
  /** Number of expenses taken over from the prototype on this start (0 if none). */
  migrated: number;
  /** Automatic copy to a file of the user's choice; absent in the demo. When IndexedDB is unavailable, this copy is the only one that lasts. */
  mirror?: FileMirror;
  /** True in the demo: separate sample data, no automatic file copy. */
  demo?: boolean;
}

const AUTOSAVE_HANDLE = "autoSaveFile";

/**
 * Copies the prototype's data the first time the app starts, if it was used in
 * this browser at this same address. The prototype's copy is left untouched.
 */
export async function migratePrototype(db: Db, storage: Storage, local: Pick<globalThis.Storage, "getItem"> | undefined): Promise<number> {
  if (await getMeta(db, MIGRATED_FLAG)) return 0;
  let count = 0;
  try {
    const raw = PROTOTYPE_KEYS.map((k) => local?.getItem(k)).find((v) => v);
    if (raw) {
      const doc = readDoc(JSON.parse(raw), today());
      await storage.save(doc);
      count = doc.claims.length;
    }
  } catch {
    // Unreadable prototype data: ignore it rather than block the app.
  }
  await setMeta(db, MIGRATED_FLAG, Date.now());
  return count;
}

function browserLocalStorage(): globalThis.Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

const DEMO_SEEDED = "demoSeeded";

async function openDemo(): Promise<OpenedStorage> {
  try {
    // If another tab leaves the demo (deleting this database), close and reload instead of blocking it.
    const db = await openDatabase(DEMO_DB, { onBlocking: (conn) => { conn.close(); window.location.reload(); } });
    const storage = indexedDbStorage(db);
    const sample = buildDemoDoc(today());
    await seedOnce(db, DEMO_SEEDED, sample.claims, sample.budgets ?? [], sample.recurring ?? [], demoFiles(sample.claims, Date.now()));
    return { storage, doc: await storage.load(), persistent: true, migrated: 0, demo: true };
  } catch {
    const storage = memoryStorage();
    const sample = buildDemoDoc(today());
    await storage.save(sample);
    for (const f of demoFiles(sample.claims, Date.now())) await storage.files.put(f);
    return { storage, doc: await storage.load(), persistent: false, migrated: 0, demo: true };
  }
}

/** How long the start waits for the linked file to be read. */
const FILE_WAIT_MS = 3000;

/** Merges the text of a linked file into the stored data; refuses what is not a backup of this app's own data. */
export async function absorbFile(storage: Storage, text: string): Promise<Doc> {
  if (isDemoBackup(text)) throw new Error("demo file");
  if (holdsFiles(text)) throw new Error("the copy has no files: it must not replace a backup that holds some");
  return storage.save(parseBackup(text, today()));
}

/** The automatic copy. What the file already holds (written by another computer sharing it) is merged in before it is overwritten. */
function mirrorOf(storage: Storage, link: HandleStore): FileMirror {
  return new FileMirror(link, (d) => buildBackup(d, Date.now()), undefined, undefined, (text) => absorbFile(storage, text));
}

export interface StartOptions {
  demo?: boolean;
  /** This window waits for another one, open on an older version of the app, to let go of the database. */
  onBlocked?: () => void;
  /**
   * A newer version of the app, open in another window, waits for this one: call `letGo` to close the database (nothing
   * can be saved any more after that). A deletion of the database is not announced: it is left to run its course.
   */
  onSuperseded?: (letGo: () => void) => void;
}

export async function openStorage(opts: StartOptions = {}): Promise<OpenedStorage> {
  if (opts.demo) return openDemo();
  let db: Db;
  try {
    db = await openDatabase(undefined, {
      onBlocked: opts.onBlocked,
      onBlocking: (conn, upgradingTo) => { if (upgradingTo != null) opts.onSuperseded?.(() => conn.close()); },
    });
  } catch (e) {
    // The data is there, written by a newer version: starting empty beside it would only confuse. The app says to reload.
    if (e instanceof NewerDatabaseError) throw e;
    const storage = memoryStorage();
    const doc = await storage.load();
    // The link cannot be remembered either: the file is chosen again at each visit, and its content merged.
    let handle: FileHandleLike | undefined;
    const mirror = mirrorOf(storage, { get: async () => handle, set: async (h) => { handle = h; } });
    await mirror.init(doc);
    return { storage, doc, persistent: false, migrated: 0, mirror };
  }
  const storage = indexedDbStorage(db);
  const migrated = await migratePrototype(db, storage, browserLocalStorage());
  // Ask the browser not to clear our data when space runs low (granted silently or not at all).
  void navigator.storage?.persist?.().catch(() => false);
  const doc = await storage.load();
  // Files left behind by something interrupted half-way. Only now: nothing is read before the code is typed.
  if (!clockProblem(Date.now())) void storage.files.sweep(Date.now()).catch(() => 0);
  const mirror = mirrorOf(storage, {
    get: async () => (await getMeta(db, AUTOSAVE_HANDLE)) as FileHandleLike | undefined,
    set: (h) => setMeta(db, AUTOSAVE_HANDLE, h),
  });
  // A linked file is read and merged before the start (so the app shows it), but never for more than a few seconds:
  // an offline drive must not keep the app on "Loading". The merge then finishes in the background, writes held back until it is done.
  await Promise.race([mirror.init(doc).catch(() => undefined), new Promise<void>((r) => setTimeout(r, FILE_WAIT_MS))]);
  const merged = mirror.status.state !== "off" && mirror.status.state !== "error";
  return { storage, doc: merged ? await storage.load() : doc, persistent: true, migrated, mirror };
}
