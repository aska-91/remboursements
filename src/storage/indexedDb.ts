import { openDB, unwrap, type DBSchema, type IDBPDatabase } from "idb";
import type { Budget, Claim, Doc, Recurring } from "../domain/types";
import { mergeDocs, normalizeBudgets, normalizeDeleted, normalizeRecurring, upgradeClaim } from "../domain/data";
import { attachmentIds } from "../domain/documents";
import { ORPHAN_AGE, type FileStore, type Storage, type StoredFile } from "./Storage";

interface Schema extends DBSchema {
  /** One record per expense, keyed by id. */
  claims: { key: string; value: Claim };
  /** Small key/value records: deletions, migration flags. */
  meta: { key: string; value: unknown };
  /** The content of the attached files, by id of the attachment. Never read with the expenses. */
  blobs: { key: string; value: StoredFile };
}

export type Db = IDBPDatabase<Schema>;

/** One step of the upgrades: brings the database from one version to the next. */
export type UpgradeStep = (db: IDBDatabase, tx: IDBTransaction) => void;

/** Creates a store that is missing; one that is already there is left alone, with its data. */
export function ensureStore(db: IDBDatabase, name: string, options?: IDBObjectStoreParameters): void {
  if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, options);
}

/**
 * The upgrades, in order: the step at index `n` goes from version `n` to `n + 1`, so the version of the database is the
 * number of steps. To change the database, ADD a step at the end, never edit one that was published: a device goes through
 * the steps it has not had yet, whatever version it comes from. A step only adds; it never deletes a store or a record.
 */
export const UPGRADE_STEPS: readonly UpgradeStep[] = [
  (db) => {
    ensureStore(db, "claims", { keyPath: "id" });
    ensureStore(db, "meta");
  },
  (db) => ensureStore(db, "blobs", { keyPath: "id" }),
  // Nothing to add: the families dining and leisure came with this version. A window still open on an older one would file
  // their expenses under "other", and erase their budgets and recurring expenses, at its first save of anything. A new number
  // makes it let go of the database and reload, and keeps an older app from opening it.
  () => {},
];

/** The database was written by a newer version of the app: this one must not touch it. */
export class NewerDatabaseError extends Error {
  override name = "NewerDatabaseError";
}

export interface OpenOptions {
  /**
   * Another connection wants to delete or upgrade this database: called with this connection.
   * `upgradingTo` is the new version, or null when the other connection wants to delete the database.
   */
  onBlocking?: (db: IDBDatabase, upgradingTo: number | null) => void;
  /** The upgrade waits for another window, still open on the older version, to close its connection. */
  onBlocked?: () => void;
  /** For the tests: the upgrades of a later version of the app. */
  steps?: readonly UpgradeStep[];
}

export async function openDatabase(name = "refund-tracker", opts: OpenOptions = {}): Promise<Db> {
  const steps = opts.steps ?? UPGRADE_STEPS;
  try {
    return await openDB<Schema>(name, steps.length, {
      blocked: () => opts.onBlocked?.(),
      blocking(_current, blockedVersion, event) {
        opts.onBlocking?.(event.target as IDBDatabase, blockedVersion);
      },
      upgrade(db, oldVersion, _newVersion, tx) {
        for (const step of steps.slice(oldVersion)) step(unwrap(db) as IDBDatabase, unwrap(tx) as IDBTransaction);
      },
    });
  } catch (e) {
    if ((e as { name?: string } | null)?.name === "VersionError") throw new NewerDatabaseError("The database comes from a newer version of the app");
    throw e;
  }
}

/** True when a record on the device has another time than the one read from it: it could not be true (see domain/clock.ts). */
function timesBroughtBack(claims: Claim[], budgets: unknown, recurring: unknown, deleted: unknown, doc: Doc): boolean {
  const moved = (raw: unknown, read: { id: string; mod: number }[]) => {
    const mods = new Map(read.map((x) => [x.id, x.mod]));
    return Array.isArray(raw) && raw.some((x) => { const m = mods.get(x?.id); return m !== undefined && x.mod > m; });
  };
  return moved(budgets, doc.budgets ?? []) || moved(recurring, doc.recurring ?? []) ||
    Object.entries(deleted ?? {}).some(([id, t]) => (doc.deleted[id] ?? t) < t) ||
    claims.some((c, k) => c.mod > doc.claims[k]!.mod || (Array.isArray(c.log) && c.log.some((l, n) => l?.t > doc.claims[k]!.log[n]!.t)));
}

async function readAll(db: Db): Promise<{ doc: Doc; repair: boolean }> {
  const tx = db.transaction(["claims", "meta"]);
  const [claims, deleted, budgets, recurring] = await Promise.all([
    tx.objectStore("claims").getAll(),
    tx.objectStore("meta").get("deleted"),
    tx.objectStore("meta").get("budgets"),
    tx.objectStore("meta").get("recurring"),
    tx.done,
  ]);
  // Records written by earlier versions may lack newer fields: complete them on the way in.
  const now = Date.now();
  const doc: Doc = { version: 3, claims: claims.map((c) => upgradeClaim(c, now)), budgets: normalizeBudgets(budgets, now), recurring: normalizeRecurring(recurring, now), deleted: normalizeDeleted(deleted, now) };
  return { doc, repair: timesBroughtBack(claims, budgets, recurring, deleted, doc) };
}

function fileStore(db: Db): FileStore {
  return {
    async put(f) {
      const tx = db.transaction("blobs", "readwrite");
      // Both are waited for: when the device is full, either can be the one that fails.
      await Promise.all([tx.store.put(f), tx.done]);
    },
    get: (id) => db.get("blobs", id),
    delete: (id) => db.delete("blobs", id),
    async present(ids) {
      const tx = db.transaction("blobs");
      const keys = await Promise.all(ids.map((id) => tx.store.getKey(id)));
      return new Set(keys.filter((k) => k !== undefined));
    },
    async sweep(now) {
      // One step over both stores: an expense saved by another window in between cannot be missed.
      const tx = db.transaction(["claims", "blobs"], "readwrite");
      const blobs = tx.objectStore("blobs");
      let removed = 0;
      const keys = await blobs.getAllKeys();
      if (keys.length) {
        const named = attachmentIds(await tx.objectStore("claims").getAll());
        for (const id of keys) {
          if (named.has(id)) continue;
          const f = await blobs.get(id);
          if (f && now - f.at > ORPHAN_AGE) { await blobs.delete(id); removed++; }
        }
      }
      await tx.done;
      return removed;
    },
  };
}

export function indexedDbStorage(db: Db, channelName = `${db.name}-changes`): Storage {
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(channelName);
  const storage: Storage = {
    files: fileStore(db),

    async load() {
      const { doc, repair } = await readAll(db);
      if (!repair) return doc;
      // Written back once, so that the wrong times are gone for good: a year before it, such a time would look true again.
      // Saving nothing new rewrites what differs. When it fails, the data is shown all the same.
      return storage.save({ version: 3, claims: [], budgets: [], recurring: [], deleted: {} }).catch(() => doc);
    },

    async save(doc, now = Date.now()) {
      // Read, merge and write in a single transaction so concurrent saves cannot interleave.
      const tx = db.transaction(["claims", "meta", "blobs"], "readwrite");
      const claims = tx.objectStore("claims");
      const meta = tx.objectStore("meta");
      const raw = await claims.getAll();
      const stored: Doc = {
        version: 3,
        claims: raw.map((c) => upgradeClaim(c, now)),
        budgets: normalizeBudgets(await meta.get("budgets"), now),
        recurring: normalizeRecurring(await meta.get("recurring"), now),
        deleted: normalizeDeleted(await meta.get("deleted"), now),
      };
      const merged = mergeDocs(stored, doc);
      const keep = new Set(merged.claims.map((c) => c.id));
      // Compared with what is really on disk, so records of an older shape get rewritten once.
      const byId = new Map(raw.map((c) => [c.id, c]));
      const writes: Promise<unknown>[] = [];
      for (const c of stored.claims) if (!keep.has(c.id)) writes.push(claims.delete(c.id));
      for (const c of merged.claims) {
        const prev = byId.get(c.id);
        if (!prev || !sameClaim(prev, c)) writes.push(claims.put(c));
      }
      // The content of a file goes with the last expense that names it. Read from what is on disk, whatever its shape.
      const named = attachmentIds(merged.claims);
      for (const id of attachmentIds(raw)) if (!named.has(id)) writes.push(tx.objectStore("blobs").delete(id));
      writes.push(meta.put(merged.deleted, "deleted"));
      // Budgets live under their own key: a window running an older version never rewrites them.
      writes.push(meta.put(merged.budgets ?? [], "budgets"));
      writes.push(meta.put(merged.recurring ?? [], "recurring"));
      await Promise.all([...writes, tx.done]);
      channel?.postMessage("saved");
      return merged;
    },

    async erase() {
      const tx = db.transaction(["claims", "meta", "blobs"], "readwrite");
      await Promise.all([tx.objectStore("claims").clear(), tx.objectStore("blobs").clear(), tx.objectStore("meta").delete("deleted"), tx.objectStore("meta").delete("budgets"), tx.objectStore("meta").delete("recurring"), tx.objectStore("meta").delete("autoSaveFile"), tx.done]);
      // The prototype's copy (readable health data) goes too: "erase everything" must mean everything.
      try {
        for (const k of ["remboursements-v1", "remboursements-v2"]) globalThis.localStorage?.removeItem(k);
      } catch {
        // storage blocked: nothing to remove
      }
      channel?.postMessage("erased");
    },

    onExternalChange(cb) {
      if (!channel) return () => {};
      const listener = (e: MessageEvent) => cb(e.data === "erased" ? "erased" : "saved");
      channel.addEventListener("message", listener);
      return () => channel.removeEventListener("message", listener);
    },
  };
  return storage;
}

/** JSON with sorted keys, so two records with the same content compare equal whatever their key order. */
function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  );
}

function sameClaim(a: Claim, b: Claim): boolean {
  return stableJson(a) === stableJson(b);
}

/**
 * Seeds the database once, whatever the number of tabs opening it at the same time:
 * the check, the writes and the flag are one transaction, and transactions on the same
 * stores run one after the other, so the second tab finds the flag and does nothing.
 */
export async function seedOnce(db: Db, flag: string, claims: Claim[], budgets: Budget[] = [], recurring: Recurring[] = [], files: StoredFile[] = []): Promise<boolean> {
  const tx = db.transaction(["claims", "meta", "blobs"], "readwrite");
  const meta = tx.objectStore("meta");
  if (await meta.get(flag)) {
    await tx.done;
    return false;
  }
  await Promise.all([...claims.map((c) => tx.objectStore("claims").put(c)), ...files.map((f) => tx.objectStore("blobs").put(f)), ...(budgets.length ? [meta.put(budgets, "budgets")] : []), ...(recurring.length ? [meta.put(recurring, "recurring")] : []), meta.put(Date.now(), flag), tx.done]);
  return true;
}

export async function getMeta(db: Db, key: string): Promise<unknown> {
  return db.get("meta", key);
}

export async function setMeta(db: Db, key: string, value: unknown): Promise<void> {
  await db.put("meta", value, key);
}
