import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as A from "../src/domain/actions";
import { deleteBudget, saveBudget } from "../src/domain/budget";
import { setBuildTime } from "../src/domain/clock";
import { importBackup } from "../src/domain/data";
import { deleteRecurring, dueOccurrences, saveRecurring, type RecurringInput } from "../src/domain/recurring";
import type { Budget, Doc, Recurring } from "../src/domain/types";
import { buildBackup, parseBackup } from "../src/export/json";
import { FileMirror, type FileHandleLike } from "../src/storage/fileMirror";
import { indexedDbStorage, openDatabase, setMeta, type Db } from "../src/storage/indexedDb";
import { OpenDoc } from "../src/storage/openDoc";
import { absorbFile } from "../src/storage/startup";
import { memoryStorage } from "../src/storage/memory";
import type { Storage } from "../src/storage/Storage";
import { claim, item } from "./fixtures";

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

/** An open window, on the very class the app uses. */
async function openWindow(storage: Storage) {
  const open = new OpenDoc(await storage.load(), storage);
  return {
    get doc() { return open.shown; },
    change: async (edit: (d: Doc) => Doc) => { await open.change((d) => edit(d)); wait(50); },
    told: () => open.refresh(),
  };
}
const onClaim = (f: (c: Doc["claims"][number], now: number) => Doc["claims"][number]) => (d: Doc): Doc =>
  ({ ...d, claims: d.claims.map((c) => (c.id === "c" ? f(c, Math.max(Date.now(), c.mod + 1)) : c)) });
const note = (text: string) => onClaim((c, now) => A.addNote(c, "2027-01-10", text, now));
const receive = (cents: number) => onClaim((c, now) => A.recordReceipt(c, "ss", cents, "2027-01-10", false, now));
const visit = () => claim({ id: "c", mod: START - DAY, log: [{ t: START - DAY, text: "Expense created" }], items: [item({ id: "ss", expected: 2000 })] });

describe("the clock is put right while the window stays open", () => {
  for (const [kind, make] of [["IndexedDB", () => indexedDbStorage(db)], ["memory", () => memoryStorage()]] as const) {
    it(`no journal entry is ever added twice, however many saves (${kind})`, async () => {
      const storage = make();
      await storage.save(doc({ claims: [visit()] }));
      vi.setSystemTime(FAST);
      const w = await openWindow(storage);
      await w.change(note("fast 1"));
      wait(1000);
      await w.change(note("fast 2"));
      vi.setSystemTime(START);
      for (let k = 1; k <= 6; k++) {
        wait(60_000);
        await w.change(note(`right ${k}`));
        expect(w.doc.claims[0]!.log).toHaveLength(3 + k);
      }
      expect(w.doc.claims[0]!.log.map((l) => l.text).filter((t) => t.includes("fast"))).toHaveLength(2);
      expect((await storage.load()).claims[0]).toEqual(w.doc.claims[0]);
      expect(Math.max(...w.doc.claims[0]!.log.map((l) => l.t))).toBeLessThanOrEqual(Date.now());
    });
  }
  it("a payment of another device is still added exactly", async () => {
    const storage = indexedDbStorage(db);
    await storage.save(doc({ claims: [visit()] }));
    const phone = receive(500)(doc({ claims: [visit()] }));
    vi.setSystemTime(FAST);
    const w = await openWindow(storage);
    await w.change(receive(1000));
    vi.setSystemTime(START);
    wait(60_000);
    for (let k = 0; k < 4; k++) await w.change(note(`n${k}`));
    await w.change((d) => importBackup(d, parseBackup(buildBackup(phone, Date.now()), "2027-01-10")).doc);
    expect(w.doc.claims[0]!.items[0]!.received).toBe(1500);
    await w.change(note("after"));
    expect(w.doc.claims[0]!.items[0]!.received).toBe(1500);
    expect(w.doc.claims[0]!.log).toHaveLength(1 + 1 + 4 + 1 + 1);
  });
  it("a window open since then does not put its old budget back over the change made in another one", async () => {
    const storage = indexedDbStorage(db);
    await storage.save(doc({ budgets: [budget({ mod: START - DAY })] }));
    vi.setSystemTime(FAST);
    const a = await openWindow(storage);
    await a.change(change(6000));
    vi.setSystemTime(START);
    const b = await openWindow(storage);
    await b.change(change(9900));
    await a.change((d) => ({ ...d, claims: [visit(), ...d.claims] })); // not told of it yet
    expect(a.doc.budgets).toMatchObject([{ amount: 9900 }]);
    await b.told();
    expect(b.doc.budgets).toMatchObject([{ amount: 9900 }]);
  });
  it("a recurring expense deleted then stays deleted, and right data keeps the very same objects", async () => {
    const storage = indexedDbStorage(db);
    vi.setSystemTime(FAST);
    const w = await openWindow(storage);
    await w.change((d) => ({ ...d, recurring: [gym()] }));
    vi.setSystemTime(START);
    await w.change((d) => deleteRecurring(d, "r", Date.now()));
    await w.told();
    expect(w.doc.recurring).toEqual([]);
    expect(w.doc).toBe(w.doc);
  });
});

/** Small deterministic generator (mulberry32). */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("whatever the clock does while windows stay open", () => {
  const YEAR = 365 * DAY;
  it("the clock goes back more than a year without the app noticing, then right again: nothing is added twice", async () => {
    // The app is two years old, so that a clock two years back is still possible.
    const LATER = START + 2 * YEAR;
    const storage = indexedDbStorage(db);
    vi.setSystemTime(LATER);
    const w = await openWindow(storage);
    await w.change((d) => ({ ...d, claims: [visit()] }));
    for (const t of ["one", "two", "three"]) { wait(60_000); await w.change(note(t)); }
    const times = w.doc.claims[0]!.log.map((l) => l.t);
    vi.setSystemTime(LATER - 1.5 * YEAR);
    void w.doc; // the check made every minute looks at the data, and keeps nothing
    vi.setSystemTime(LATER + 10 * 60_000);
    await w.change(note("four"));
    expect(w.doc.claims[0]!.log.map((l) => l.t).slice(0, 4)).toEqual(times); // none has a false date
    expect(w.doc.claims[0]!.log).toHaveLength(5);
    expect((await storage.load()).claims[0]).toEqual(w.doc.claims[0]);
  });
  it("a clock just over a year fast, put right, and six days without touching the open window", async () => {
    for (const storage of [indexedDbStorage(db), memoryStorage()]) {
      vi.setSystemTime(START);
      const w = await openWindow(storage);
      await w.change((d) => ({ ...d, claims: [visit()] }));
      vi.setSystemTime(START + YEAR + 3 * DAY);
      await w.change(note("fast 1"));
      vi.setSystemTime(START + YEAR + 5 * DAY);
      await w.change(note("fast 2"));
      vi.setSystemTime(START);
      for (let d = 0; d < 6; d++) { void w.doc; wait(DAY); }
      await w.change(note("right"));
      expect(w.doc.claims[0]!.log).toHaveLength(4);
      await w.told();
      expect(w.doc.claims[0]!.log).toHaveLength(4);
    }
  });
  it("saves under way, one after the other, and another window told meanwhile: nothing is lost nor doubled", async () => {
    const storage = indexedDbStorage(db);
    await storage.save(doc({ claims: [visit()] }));
    const a = await openWindow(storage), b = await openWindow(storage);
    await Promise.all([a.change(note("a1")), a.change(note("a2")), a.told(), b.change(note("b1")), a.change(note("a3")), b.told()]);
    await a.told();
    await b.told();
    expect(a.doc).toEqual(b.doc);
    expect(a.doc.claims[0]!.log).toHaveLength(5);
  });
  it("a change that could not be saved is kept through a reading, and saved with the next one", async () => {
    const real = memoryStorage(doc({ claims: [visit()] }));
    let broken = true;
    const storage: Storage = { ...real, save: (d, now) => (broken ? Promise.reject(new Error("full")) : real.save(d, now)) };
    const w = await openWindow(storage);
    await expect(w.change(note("kept"))).rejects.toThrow("full");
    await w.told();
    expect(w.doc.claims[0]!.log).toHaveLength(2);
    broken = false;
    await w.change(note("next"));
    expect((await real.load()).claims[0]!.log).toHaveLength(3);
  });

  for (const [kind, make, runs] of [["IndexedDB", () => indexedDbStorage(db), 60], ["memory", () => memoryStorage(), 200]] as const) {
    it(`random moves of the clock, changes and readings, in two windows: each action once, the money exact (${kind})`, async () => {
      let brought = 0;
      for (let seed = 1; seed <= runs; seed++) {
        const r = rng(seed);
        if (kind === "IndexedDB") { db.close(); db = await openDatabase((name = `moving-${++n}`)); }
        const storage = make();
        vi.setSystemTime(START);
        await storage.save(doc({ claims: [visit()] }));
        let windows = [await openWindow(storage), await openWindow(storage)];
        const written: string[] = [];
        let paid = 0;
        for (let k = 0; k < 25; k++) {
          const at = Math.floor(r() * 2);
          const w = windows[at]!;
          const what = r();
          if (what < 0.35) {
            // Anywhere the app accepts: often close to a year from the dates recorded, where they start or stop looking impossible.
            const around = w.doc.claims[0]!.log.at(-1)!.t;
            const to = r() < 0.5 ? around - YEAR + Math.floor((r() - 0.5) * 4 * DAY) : START + Math.floor(r() * 4 * YEAR);
            vi.setSystemTime(Math.max(START, Math.min(START + 4 * YEAR, to)));
          } else if (what < 0.5) wait(Math.floor(r() * 3 * DAY));
          else if (what < 0.6) windows.forEach((x) => void x.doc); // the check made every minute
          else if (what < 0.65) { windows = [await openWindow(storage), windows[1]!]; await windows[1]!.told(); } // reloaded
          else if (what < 0.85) { const t = `n${k}`; written.push(t); await w.change(note(t)); }
          else { const cents = 1 + Math.floor(r() * 50); paid += cents; await w.change(receive(cents)); }
          if (what >= 0.65) await windows[1 - at]!.told(); // only a change in another window is announced
          const seen = windows.map((x) => x.doc.claims[0]!);
          expect(seen[1], `seed ${seed} step ${k}`).toEqual(seen[0]);
          const texts = seen[0]!.log.map((l) => l.text);
          expect(texts.filter((t) => !t.startsWith("Received")).slice(1).map((t) => t.split(": ")[1]).sort(), `seed ${seed} step ${k}`).toEqual([...written].sort());
          expect(seen[0]!.items[0]!.received ?? 0, `seed ${seed} step ${k}`).toBe(paid);
          expect(new Set(seen[0]!.log.map((l) => `${l.t} ${l.text}`)).size).toBe(texts.length);
        }
        const last = windows[0]!.doc.claims[0]!;
        expect(last.log.filter((l) => l.text.startsWith("Received")).reduce((s, l) => s + Math.round(Number(/€([\d.]+)/.exec(l.text)![1]) * 100), 0)).toBe(paid);
        if (last.log.some((l, k) => k && l.t - last.log[k - 1]!.t === 1)) brought++;
      }
      expect(brought).toBeGreaterThan(runs / 10); // times really were brought back
    });
  }
});
