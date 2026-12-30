import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { indexedDbStorage, openDatabase, seedOnce } from "../src/storage/indexedDb";
import { memoryStorage } from "../src/storage/memory";
import { migratePrototype, PROTOTYPE_KEYS } from "../src/storage/startup";
import type { Storage } from "../src/storage/Storage";
import type { Doc } from "../src/domain/types";
import { claim } from "./fixtures";

let n = 0;
const doc = (claims: Doc["claims"], deleted: Doc["deleted"] = {}, budgets: NonNullable<Doc["budgets"]> = []): Doc => ({ version: 3, claims, budgets, recurring: [], deleted });
const freshDb = () => openDatabase(`test-${++n}`);

function contract(name: string, make: () => Promise<Storage>) {
  describe(`${name} storage`, () => {
    it("starts empty", async () => {
      expect(await (await make()).load()).toEqual(doc([]));
    });
    it("keeps budgets: newest version wins, a later deletion removes them, erase clears them", async () => {
      const s = await make();
      const b1 = { id: "b1", kind: "monthly" as const, scope: "groceries", amount: 40000, mod: 10 };
      await s.save(doc([], {}, [b1]));
      await s.save(doc([], {}, [{ ...b1, amount: 30000, mod: 20 }, { id: "b2", kind: "project" as const, scope: "Summer", amount: 90000, mod: 5 }]));
      await s.save(doc([], {}, [{ ...b1, amount: 99999, mod: 15 }])); // older: ignored
      const loaded = (await s.load()).budgets!.slice().sort((x, y) => x.id.localeCompare(y.id));
      expect(loaded.map((x) => [x.id, x.amount])).toEqual([["b1", 30000], ["b2", 90000]]);
      await s.save(doc([], { b2: 30 }));
      expect((await s.load()).budgets!.map((x) => x.id)).toEqual(["b1"]);
      await s.erase();
      expect((await s.load()).budgets).toEqual([]);
    });
    it("keeps recurring models: newest wins, a later deletion removes them, erase clears them", async () => {
      const s = await make();
      const r1 = { id: "r1", label: "Mutuelle", category: "insurance" as const, subcategory: "", beneficiary: "", project: "", amount: 4500, frequency: "monthly" as const, start: "2026-01-05", end: "", from: "2026-01-05", paused: false, mod: 10 };
      const withRec = (recurring: (typeof r1)[], deleted: Doc["deleted"] = {}): Doc => ({ ...doc([], deleted), recurring });
      await s.save(withRec([r1]));
      await s.save(withRec([{ ...r1, amount: 5000, mod: 20 }, { ...r1, id: "r2", label: "Gym", mod: 5 }]));
      await s.save(withRec([{ ...r1, amount: 1, mod: 15 }])); // older: ignored
      const loaded = (await s.load()).recurring!.slice().sort((x, y) => x.id.localeCompare(y.id));
      expect(loaded.map((x) => [x.id, x.amount])).toEqual([["r1", 5000], ["r2", 4500]]);
      await s.save(withRec([], { r2: 30 }));
      expect((await s.load()).recurring!.map((x) => x.id)).toEqual(["r1"]);
      await s.erase();
      expect((await s.load()).recurring).toEqual([]);
    });
    it("saves and loads back", async () => {
      const s = await make();
      const d = doc([claim({ id: "a" }), claim({ id: "b" })], { z: 3 });
      await s.save(d);
      const back = await s.load();
      expect(back.claims.map((c) => c.id).sort()).toEqual(["a", "b"]);
      expect(back.deleted).toEqual({ z: 3 });
      expect(back.claims.find((c) => c.id === "a")).toEqual(d.claims[0]);
    });
    it("two windows saving different expenses do not erase each other", async () => {
      const s = await make();
      await s.save(doc([claim({ id: "a", mod: 1 })]));
      const windowA = await s.load();
      const windowB = await s.load();
      await s.save({ ...windowA, claims: [...windowA.claims, claim({ id: "fromA", mod: 2 })] });
      const merged = await s.save({ ...windowB, claims: [...windowB.claims, claim({ id: "fromB", mod: 3 })] });
      expect(merged.claims.map((c) => c.id).sort()).toEqual(["a", "fromA", "fromB"]);
    });
    it("the newest edit of an expense wins", async () => {
      const s = await make();
      await s.save(doc([claim({ id: "a", label: "new", mod: 20 })]));
      await s.save(doc([claim({ id: "a", label: "stale", mod: 10 })]));
      expect((await s.load()).claims[0]!.label).toBe("new");
    });
    it("a permanent deletion is applied and remembered", async () => {
      const s = await make();
      await s.save(doc([claim({ id: "a", mod: 5 }), claim({ id: "b", mod: 5 })]));
      await s.save(doc([claim({ id: "b", mod: 5 })], { a: 10 }));
      // An old copy coming back (e.g. a stale window) must not resurrect it.
      await s.save(doc([claim({ id: "a", mod: 5 })]));
      const back = await s.load();
      expect(back.claims.map((c) => c.id)).toEqual(["b"]);
      expect(back.deleted).toEqual({ a: 10 });
    });
  });
}

contract("memory", async () => memoryStorage());
contract("IndexedDB", async () => indexedDbStorage(await freshDb()));

describe("IndexedDB specifics", () => {
  it("data survives reopening the database", async () => {
    const name = `test-${++n}`;
    const db1 = await openDatabase(name);
    await indexedDbStorage(db1).save(doc([claim({ id: "a" })]));
    db1.close();
    const db2 = await openDatabase(name);
    expect((await indexedDbStorage(db2).load()).claims.map((c) => c.id)).toEqual(["a"]);
  });
  it("notifies other windows after a save", async () => {
    const db = await freshDb();
    const writer = indexedDbStorage(db, `chan-${n}`);
    const reader = indexedDbStorage(db, `chan-${n}`);
    const got = new Promise<void>((resolve) => reader.onExternalChange(() => resolve()));
    await writer.save(doc([claim()]));
    await expect(got).resolves.toBeUndefined();
  });
});

describe("taking over the prototype's data", () => {
  const legacy = JSON.stringify({ v: 2, claims: [{ id: "p1", label: "Pharmacie", cat: "Pharmacie", amount: 12.5, items: [] }], deleted: {} });
  const local = (v: string | null, key = PROTOTYPE_KEYS[0]!) => ({ getItem: (k: string) => (k === key ? v : null) });

  it("imports once, converting the prototype format", async () => {
    const db = await freshDb();
    const s = indexedDbStorage(db);
    expect(await migratePrototype(db, s, local(legacy))).toBe(1);
    expect((await s.load()).claims[0]).toMatchObject({ id: "p1", category: "pharmacy", amount: 1250 });
    // Second start: not imported again, even if the user later deleted everything.
    expect(await migratePrototype(db, s, local(legacy))).toBe(0);
  });
  it("reads the older v1 key too", async () => {
    const db = await freshDb();
    expect(await migratePrototype(db, indexedDbStorage(db), local(legacy, "remboursements-v1"))).toBe(1);
  });
  it("ignores missing or broken data", async () => {
    const db1 = await freshDb();
    expect(await migratePrototype(db1, indexedDbStorage(db1), local(null))).toBe(0);
    const db2 = await freshDb();
    expect(await migratePrototype(db2, indexedDbStorage(db2), local("{not json"))).toBe(0);
    const db3 = await freshDb();
    expect(await migratePrototype(db3, indexedDbStorage(db3), undefined)).toBe(0);
  });
});

describe("data written by an older version of the app", () => {
  // Exactly what the live version stored before families / stores existed: no `store`, no `subcategory`.
  const old = () => {
    const { store: _s, subcategory: _c, ...rest } = claim({ id: "old1", label: "Old return", category: "item_return" });
    return rest;
  };

  it("is completed with the new fields when loaded", async () => {
    const db = await freshDb();
    await db.put("claims", old() as never);
    const doc = await indexedDbStorage(db).load();
    expect(doc.claims).toHaveLength(1);
    expect(doc.claims[0]).toMatchObject({ id: "old1", label: "Old return", store: "", subcategory: "" });
  });

  it("is completed when merged during a save, and the record is upgraded", async () => {
    const db = await freshDb();
    await db.put("claims", old() as never);
    const s = indexedDbStorage(db);
    const merged = await s.save({ version: 3, claims: [claim({ id: "new1" })], deleted: {} });
    expect(merged.claims.map((c) => c.id).sort()).toEqual(["new1", "old1"]);
    expect(merged.claims.every((c) => c.store === "" && c.subcategory === "")).toBe(true);
    expect(((await db.get("claims", "old1")) as unknown as { store: string }).store).toBe("");
  });

  it("keeps everything else untouched", async () => {
    const db = await freshDb();
    const raw = old();
    await db.put("claims", raw as never);
    const [c] = (await indexedDbStorage(db).load()).claims;
    expect({ ...c, store: undefined, subcategory: undefined }).toEqual({ ...raw, store: undefined, subcategory: undefined });
  });
});

describe("erasing everything", () => {
  const erasable: [string, () => Promise<Storage>][] = [
    ["memory", async () => memoryStorage()],
    ["IndexedDB", async () => indexedDbStorage(await freshDb())],
  ];
  for (const [name, make] of erasable) {
    it(`${name}: removes every expense and the deletion records`, async () => {
      const s = await make();
      await s.save(doc([claim({ id: "a" }), claim({ id: "b" })], { gone: 5 }));
      await s.erase();
      expect(await s.load()).toEqual(doc([]));
      // Data saved afterwards works normally.
      await s.save(doc([claim({ id: "c" })]));
      expect((await s.load()).claims.map((c) => c.id)).toEqual(["c"]);
    });
  }

  it("keeps the flag that the prototype's data was already taken over, so it is not imported again", async () => {
    const db = await freshDb();
    const s = indexedDbStorage(db);
    const legacy = JSON.stringify({ v: 2, claims: [{ id: "p1", label: "Old", cat: "Pharmacie", amount: 5, items: [] }], deleted: {} });
    const local = { getItem: (k: string) => (k === PROTOTYPE_KEYS[0] ? legacy : null) };
    expect(await migratePrototype(db, s, local)).toBe(1);
    await s.erase();
    expect((await s.load()).claims).toEqual([]);
    expect(await migratePrototype(db, s, local)).toBe(0);
    expect((await s.load()).claims).toEqual([]);
  });

  it("tells the other windows, which must reload instead of saving their copy back", async () => {
    const db = await freshDb();
    const writer = indexedDbStorage(db, `erase-${n}`);
    const reader = indexedDbStorage(db, `erase-${n}`);
    const kind = new Promise<string>((resolve) => reader.onExternalChange((k) => resolve(k)));
    await writer.erase();
    expect(await kind).toBe("erased");
  });
});

describe("seeding the demo database", () => {
  it("two tabs opening it at the same moment seed it only once", async () => {
    const name = `seed-${++n}`;
    const tab1 = await openDatabase(name);
    const tab2 = await openDatabase(name);
    // Each tab builds its own sample data, with its own random ids.
    const sample = () => [claim({ id: `${Math.random()}` }), claim({ id: `${Math.random()}` })];
    const results = await Promise.all([seedOnce(tab1, "seeded", sample()), seedOnce(tab2, "seeded", sample())]);
    expect(results.sort()).toEqual([false, true]);
    expect((await indexedDbStorage(tab1).load()).claims).toHaveLength(2);
  });
  it("seeds again only on a new database, and keeps what the user did in it", async () => {
    const db = await freshDb();
    expect(await seedOnce(db, "seeded", [claim({ id: "x" })], [{ id: "bud", kind: "monthly", scope: "all", amount: 100, mod: 1 }])).toBe(true);
    expect((await indexedDbStorage(db).load()).budgets).toHaveLength(1);
    await indexedDbStorage(db).save(doc([claim({ id: "mine" })]));
    expect(await seedOnce(db, "seeded", [claim({ id: "y" })])).toBe(false);
    expect((await indexedDbStorage(db).load()).claims.map((c) => c.id).sort()).toEqual(["mine", "x"]);
  });
});
