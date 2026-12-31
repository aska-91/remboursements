import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteBudget, saveBudget } from "../src/domain/budget";
import { setBuildTime } from "../src/domain/clock";
import { importBackup } from "../src/domain/data";
import { deleteRecurring, dueOccurrences, saveRecurring, type RecurringInput } from "../src/domain/recurring";
import type { Budget, Doc, Recurring } from "../src/domain/types";
import { buildBackup, parseBackup } from "../src/export/json";
import { FileMirror, type FileHandleLike } from "../src/storage/fileMirror";
import { indexedDbStorage, openDatabase, setMeta, type Db } from "../src/storage/indexedDb";
import { absorbFile } from "../src/storage/startup";
import { claim } from "./fixtures";

/**
 * A device whose clock was two years fast, then put right. The clock of these tests never stands still: every reading
 * happens later than the one before, as in the app, where the device is read at the start and again by each save.
 */
const DAY = 86_400_000;
const START = Date.UTC(2027, 0, 10, 10, 0);
const FAST = START + 730 * DAY;
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** Every reading of the time moves it on. */
function keepMoving() {
  const real = Date.now;
  vi.spyOn(Date, "now").mockImplementation(() => { const t = real.call(Date); vi.setSystemTime(t + 7); return t; });
}

const budget = (p: Partial<Budget> = {}): Budget => ({ id: "b", kind: "monthly", scope: "all", amount: 5000, mod: FAST, ...p });
const gym = (p: Partial<Recurring> = {}): Recurring => ({
  id: "r", label: "Gym", category: "other", subcategory: "", beneficiary: "", project: "", amount: 2000, frequency: "monthly",
  start: "2026-11-05", end: "", from: "2026-11-05", paused: false, mod: FAST, ...p,
});
const gymInput = (amount: number): RecurringInput => ({ id: "r", label: "Gym", category: "other", subcategory: "", beneficiary: "", project: "", amount, frequency: "monthly", start: "2026-11-05", end: "" });
const doc = (p: Partial<Doc> = {}): Doc => ({ version: 3, claims: [], budgets: [], recurring: [], deleted: {}, ...p });
const change = (amount: number) => (d: Doc) => saveBudget(d, { id: "b", kind: "monthly", scope: "all", amount }, Date.now());

let n = 0;
let db: Db;
let name = "";
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  setBuildTime(Date.UTC(2026, 11, 31));
  keepMoving();
  db = await openDatabase((name = `moving-${++n}`));
});
afterEach(() => { db.close(); vi.restoreAllMocks(); vi.useRealTimers(); setBuildTime(0); });

/** What the device holds, written while its clock was fast. */
async function onDevice(d: Partial<Doc>) {
  for (const c of d.claims ?? []) await db.put("claims", c);
  for (const k of ["budgets", "recurring", "deleted"] as const) if (d[k]) await setMeta(db, k, d[k]);
}
/** Read at the start, changed a while later, then read again by a new start. */
async function session(edit: (d: Doc) => Doc): Promise<Doc> {
  const storage = indexedDbStorage(db);
  const memory = await storage.load();
  wait(3 * 60_000);
  await storage.save(edit(memory));
  wait(60_000);
  db.close();
  db = await openDatabase(name);
  return indexedDbStorage(db).load();
}

describe("a time far ahead on the device: what is changed afterwards is what stays", () => {
  it("a budget changed", async () => {
    await onDevice({ budgets: [budget()] });
    expect((await session(change(9900))).budgets).toMatchObject([{ amount: 9900 }]);
    expect((await session(change(12000))).budgets).toMatchObject([{ amount: 12000 }]);
  });
  it("a budget deleted, even an instant after the reading", async () => {
    await onDevice({ budgets: [budget()] });
    const storage = indexedDbStorage(db);
    const memory = await storage.load();
    expect((await storage.save(deleteBudget(memory, "b", Date.now()))).budgets).toEqual([]);
    expect((await session((d) => d)).budgets).toEqual([]);
  });
  it("a recurring expense changed, then deleted: it does not come back, nor create expenses again", async () => {
    await onDevice({ recurring: [gym()] });
    expect((await session((d) => saveRecurring(d, gymInput(2500), "2027-01-10", Date.now()))).recurring).toMatchObject([{ amount: 2500 }]);
    const after = await session((d) => deleteRecurring(d, "r", Date.now()));
    expect(after.recurring).toEqual([]);
    expect(dueOccurrences(after, "2027-01-10")).toEqual([]);
  });
  it("also when the device could only be read by the save (no correction written before)", async () => {
    await onDevice({ budgets: [budget()], recurring: [gym()] });
    const file = parseBackup(JSON.stringify(doc({ budgets: [budget()], recurring: [gym()] })), "2027-01-10");
    wait(5 * DAY);
    const saved = await indexedDbStorage(db).save(deleteRecurring(change(9900)(file), "r", Date.now()));
    expect(saved).toMatchObject({ budgets: [{ amount: 9900 }], recurring: [] });
  });
});

describe("the device is put right at the first reading", () => {
  it("the times that could not be true are written back, once, for good", async () => {
    await onDevice({ budgets: [budget()], recurring: [gym()], deleted: { x: FAST }, claims: [claim({ id: "c", mod: FAST, log: [{ t: FAST, text: "Expense created" }] })] });
    const loaded = await indexedDbStorage(db).load();
    const raw = async () => ({ budgets: await db.get("meta", "budgets"), recurring: await db.get("meta", "recurring"), deleted: await db.get("meta", "deleted"), claims: await db.getAll("claims") });
    const first = await raw();
    expect(first).toEqual({ budgets: loaded.budgets, recurring: loaded.recurring, deleted: loaded.deleted, claims: loaded.claims });
    for (const t of [loaded.budgets![0]!.mod, loaded.recurring![0]!.mod, loaded.deleted.x!, loaded.claims[0]!.mod]) expect(t).toBeLessThan(START);
    // Two years later FAST is a possible time, but nothing on the device has it any more.
    vi.setSystemTime(FAST);
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    expect(await indexedDbStorage(db).load()).toEqual(loaded);
    expect(put).not.toHaveBeenCalled(); // right data is only read
    expect(await raw()).toEqual(first);
  });
  it("not by a device whose own clock is the wrong one", async () => {
    await onDevice({ budgets: [budget({ mod: START })] });
    vi.setSystemTime(0);
    expect((await indexedDbStorage(db).load()).budgets![0]!.mod).toBe(START);
    expect(await db.get("meta", "budgets")).toMatchObject([{ mod: START }]);
  });
  it("damaged records do not stop the reading", async () => {
    await setMeta(db, "budgets", [null, 5, budget()]);
    await db.put("claims", { ...claim({ id: "c" }), log: [null, "x"], mod: 1e20 } as never);
    await db.put("claims", { ...claim({ id: "d" }), log: "?" } as never);
    const d = await indexedDbStorage(db).load();
    expect([d.claims.length, d.budgets!.length]).toEqual([2, 1]);
  });
});

describe("the same time in a file", () => {
  const old = () => JSON.stringify(doc({ budgets: [budget()], recurring: [gym()], deleted: { gone: FAST } }));
  const importInto = (d: Doc) => importBackup(d, parseBackup(old(), "2027-01-10"));

  it("imported again after a change or a deletion, it brings nothing back, however long after", () => {
    let here = importInto(doc()).doc;
    wait(60_000);
    here = deleteRecurring(change(9900)(here), "r", Date.now());
    for (const pause of [0, 1000, 2 * DAY, 200 * DAY]) {
      wait(pause);
      const again = importInto(here);
      expect(again.extras).toBe(0);
      expect(again.doc).toMatchObject({ budgets: [{ amount: 9900 }], recurring: [] });
    }
    expect(importInto(deleteBudget(here, "b", Date.now())).doc.budgets).toEqual([]);
  });
  it("a deletion it holds does not win over a budget changed since", () => {
    const here = change(9900)(doc({ budgets: [budget({ id: "b", mod: START - 90 * DAY })] }));
    const file = parseBackup(JSON.stringify(doc({ deleted: { b: FAST } })), "2027-01-10");
    wait(2 * DAY);
    expect(importBackup(here, file).doc.budgets).toMatchObject([{ amount: 9900 }]);
  });
  it("in the automatic file: read again at each write, it never undoes a change, and is put right there too", async () => {
    let text = old();
    const handle: FileHandleLike = { name: "f.json", getFile: async () => ({ text: async () => text }), createWritable: async () => ({ write: async (t) => { text = t; }, close: async () => {} }) };
    const storage = indexedDbStorage(db);
    const mirror = new FileMirror({ get: async () => handle, set: async () => {} }, (d) => buildBackup(d, Date.now()), 1, undefined, (t) => absorbFile(storage, t));
    await mirror.init(await storage.load());
    let memory = await storage.load();
    expect(memory.budgets).toMatchObject([{ amount: 5000 }]);
    const stale = old();
    for (const edit of [change(9900), (d: Doc) => deleteRecurring(d, "r", Date.now()), (d: Doc) => deleteBudget(d, "b", Date.now())]) {
      wait(5 * 60_000);
      memory = await storage.save(edit(memory));
      text = stale; // another computer, not up to date, put the old file back
      mirror.schedule(memory);
      await mirror.flush();
      memory = await storage.load();
      expect(memory.budgets!.map((b) => b.amount)).toEqual(memory.deleted.b ? [] : [9900]);
      expect(memory.recurring).toHaveLength(memory.deleted.r ? 0 : 1);
    }
    expect(memory).toMatchObject({ budgets: [], recurring: [] });
    const written = JSON.parse(text) as Doc;
    expect(written).toMatchObject({ budgets: [], recurring: [] });
    expect(Math.max(...Object.values(written.deleted))).toBeLessThanOrEqual(Date.now());
  });
});
