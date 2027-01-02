import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { ensureStore, indexedDbStorage, NewerDatabaseError, openDatabase, UPGRADE_STEPS, type UpgradeStep } from "../src/storage/indexedDb";
import { claim } from "./fixtures";

/** What a later version of the app would add: one more store. */
const later: readonly UpgradeStep[] = [...UPGRADE_STEPS, (db) => ensureStore(db, "later" as "blobs")];
let n = 0;
const name = () => `upgrade-${++n}`;
const doc = { version: 3 as const, claims: [claim({ id: "a", mod: 5 }), claim({ id: "b", mod: 6 })], budgets: [], recurring: [], deleted: { z: 3 } };
const stores = (db: { objectStoreNames: DOMStringList }) => [...db.objectStoreNames];

describe("upgrading the database", () => {
  it("keeps every record when a later version adds a store", async () => {
    const db = name();
    const old = await openDatabase(db);
    await indexedDbStorage(old).save(doc);
    old.close();
    const next = await openDatabase(db, { steps: later });
    expect(next.version).toBe(UPGRADE_STEPS.length + 1);
    expect(stores(next)).toEqual(["blobs", "claims", "later", "meta"]);
    const back = await indexedDbStorage(next).load();
    expect(back.claims).toEqual(doc.claims);
    expect(back.deleted).toEqual(doc.deleted);
  });

  it("goes through every step on a new device, and through none when nothing changed", async () => {
    const db = name();
    const first = await openDatabase(db, { steps: later });
    expect(stores(first)).toEqual(["blobs", "claims", "later", "meta"]);
    first.close();
    const step = vi.fn();
    (await openDatabase(db, { steps: later.map(() => step) })).close();
    expect(step).not.toHaveBeenCalled();
  });

  it("a step met by a store that already exists leaves it, with its data", async () => {
    const db = name();
    const old = await openDatabase(db);
    await indexedDbStorage(old).save(doc);
    old.close();
    const next = await openDatabase(db, { steps: [...UPGRADE_STEPS, ...UPGRADE_STEPS] }); // the first steps played again
    expect((await indexedDbStorage(next).load()).claims).toHaveLength(2);
  });

  it("with another window open: both are told, the open one can still save, and the upgrade goes on once it lets go", async () => {
    const db = name();
    let letGo: (() => void) | undefined;
    const told: (number | null)[] = [];
    const old = await openDatabase(db, { onBlocking: (conn, to) => { told.push(to); letGo = () => conn.close(); } });
    await indexedDbStorage(old).save(doc);
    const onBlocked = vi.fn();
    let done = false;
    const upgrading = openDatabase(db, { steps: later, onBlocked }).then((d) => { done = true; return d; });
    await vi.waitFor(() => expect(onBlocked).toHaveBeenCalledTimes(1));
    expect(told).toEqual([UPGRADE_STEPS.length + 1]);
    // A form was open there: what it saves before leaving is not lost.
    await indexedDbStorage(old).save({ ...doc, claims: [...doc.claims, claim({ id: "typed", mod: 7 })] });
    expect(done).toBe(false);
    letGo!();
    const next = await upgrading;
    expect((await indexedDbStorage(next).load()).claims.map((c) => c.id).sort()).toEqual(["a", "b", "typed"]);
  });

  it("an older version of the app refuses a newer database, clearly and without touching it", async () => {
    const db = name();
    const next = await openDatabase(db, { steps: later });
    await indexedDbStorage(next).save(doc);
    await expect(openDatabase(db)).rejects.toBeInstanceOf(NewerDatabaseError);
    expect((await indexedDbStorage(next).load()).claims).toHaveLength(2);
  });

  it("from the version before the attached files: the data stays, files can be kept, and the other window still open loses nothing", async () => {
    const db = name();
    let letGo: (() => void) | undefined;
    const old = await openDatabase(db, { steps: UPGRADE_STEPS.slice(0, 1), onBlocking: (conn) => { letGo = () => conn.close(); } });
    expect([old.version, stores(old)]).toEqual([1, ["claims", "meta"]]);
    // As that version wrote them.
    const write = async (c: (typeof doc.claims)[number]) => { await old.put("claims", c); };
    for (const c of doc.claims) await write(c);
    await old.put("meta", { z: 3 }, "deleted");
    const onBlocked = vi.fn();
    const upgrading = openDatabase(db, { onBlocked });
    await vi.waitFor(() => expect(onBlocked).toHaveBeenCalled());
    await write(claim({ id: "typed", mod: 7 }));
    letGo!();
    const next = await upgrading;
    expect([next.version, stores(next)]).toEqual([UPGRADE_STEPS.length, ["blobs", "claims", "meta"]]);
    const s = indexedDbStorage(next);
    const back = await s.load();
    expect(back.claims.slice(0, 2)).toEqual(doc.claims);
    expect(back.claims.map((c) => c.id)).toEqual(["a", "b", "typed"]);
    expect(back.deleted).toEqual({ z: 3 });
    await s.files.put({ id: "f", mime: "image/png", bytes: new ArrayBuffer(3), at: 1 });
    expect((await s.files.get("f"))!.bytes.byteLength).toBe(3);
  });
});
