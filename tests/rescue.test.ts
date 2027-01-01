import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { indexedDbStorage, openDatabase } from "../src/storage/indexedDb";
import { rawDump } from "../src/storage/rescue";
import { parseBackup } from "../src/export/json";
import { claim, TODAY } from "./fixtures";

describe("the raw copy offered by the crash screen", () => {
  it("imports back with the expenses, the budgets, the recurring models and the deletions", async () => {
    const db = await openDatabase();
    await indexedDbStorage(db).save({
      version: 3, claims: [claim({ id: "kept" })],
      budgets: [{ id: "b1", kind: "monthly", scope: "all", amount: 50000, mod: 1 }],
      recurring: [], deleted: { gone: 9 },
    });
    db.close();
    const back = parseBackup(await rawDump(), TODAY);
    expect(back.claims.map((c) => c.id)).toEqual(["kept"]);
    expect(back.budgets).toHaveLength(1);
    expect(back.deleted).toEqual({ gone: 9 });
  });
  it("says that it needs this version of the app when an expense has documents", async () => {
    const db = await openDatabase();
    await indexedDbStorage(db).erase();
    const version = async (c: ReturnType<typeof claim>) => { await indexedDbStorage(db).save({ version: 3, claims: [c], budgets: [], recurring: [], deleted: {} }); return JSON.parse(await rawDump()).version; };
    expect(await version(claim({ id: "a" }))).toBe(3);
    expect(await version(claim({ id: "b", docs: [] }))).toBe(4);
    db.close();
    expect(parseBackup(await rawDump(), TODAY).claims).toHaveLength(2);
  });
});
