import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import * as D from "../src/domain/documents";
import { addNote } from "../src/domain/actions";
import { formatVersion, importBackup, readDoc } from "../src/domain/data";
import type { Budget, Claim, Doc, Recurring } from "../src/domain/types";
import { buildBackup, parseBackup } from "../src/export/json";
import { FileMirror } from "../src/storage/fileMirror";
import { indexedDbStorage, NewerDatabaseError, openDatabase, UPGRADE_STEPS, type Db } from "../src/storage/indexedDb";
import { memoryStorage } from "../src/storage/memory";
import { rawDump } from "../src/storage/rescue";
import { absorbFile } from "../src/storage/startup";
import { claim, NOW, TODAY } from "./fixtures";

const doc = (p: Partial<Doc> = {}): Doc => ({ version: 3, claims: [], budgets: [], recurring: [], deleted: {}, ...p });
const coffee = claim({ id: "coffee", category: "dining", subcategory: "Café", items: [], mod: NOW, log: [{ t: NOW, text: "Expense created" }] });
const market = claim({ id: "market", category: "groceries", items: [], mod: NOW, log: [{ t: NOW, text: "Expense created" }] });
const budget = (scope: string, kind: Budget["kind"] = "monthly"): Budget => ({ id: `b-${scope}`, kind, scope, amount: 5000, mod: NOW });
const pass = (category: Recurring["category"]): Recurring => ({ id: `r-${category}`, label: "Pass", category, subcategory: "", beneficiary: "", project: "", amount: 1900, frequency: "monthly", start: "2026-09-01", end: "", from: "2026-09-01", paused: false, mod: NOW });

/** How the app read data before these families existed (measured with that version in a browser): unknown category = "other"; budget or recurring expense dropped. */
const OLD = ["gp", "specialist", "pharmacy", "dental_optical", "lab_tests", "physio", "insurance", "purchase", "item_return", "travel", "family", "groceries", "other"];
const oldRead = (d: Doc): Doc => ({
  ...d, claims: d.claims.map((c) => (OLD.includes(c.category) ? c : { ...c, category: "other" })),
  budgets: d.budgets!.filter((b) => b.kind === "project" || ["all", "health", "shopping", ...OLD].includes(b.scope)),
  recurring: d.recurring!.filter((r) => OLD.includes(r.category)),
});
const oldImport = (mine: Doc, text: string): Doc => {
  const raw = JSON.parse(text) as Omit<Doc, "version"> & { version: number };
  if (raw.version > 4) throw new Error("newer version");
  return importBackup(mine, oldRead({ ...raw, version: 3 })).doc;
};

describe("the version of the files", () => {
  const version = (p: Partial<Doc>) => JSON.parse(buildBackup(doc(p), NOW)).version;
  const withDoc = D.addDoc(market, "Invoice", NOW + 1);
  it("is 5 as soon as an expense, a monthly budget or a recurring expense is in one of the new families, 3 or 4 otherwise", () => {
    expect(version({ claims: [market], budgets: [budget("groceries"), budget("all")], recurring: [pass("other")] })).toBe(3);
    expect(version({ claims: [withDoc] })).toBe(4);
    expect(version({ claims: [market, coffee] })).toBe(5);
    expect(version({ claims: [withDoc, { ...coffee, category: "leisure" }] })).toBe(5);
    expect(version({ claims: [{ ...coffee, archived: true, cancelled: true }] })).toBe(5);
    expect(version({ claims: [market], budgets: [budget("dining")] })).toBe(5);
    expect(version({ claims: [market], recurring: [pass("leisure")] })).toBe(5);
    // A trip named like a family is only a name.
    expect(version({ claims: [{ ...market, project: "dining" }], budgets: [budget("dining", "project")] })).toBe(3);
    // Damaged records do not stop an emergency copy.
    expect(formatVersion({ claims: [null as never, {}], budgets: "x", recurring: [null, 5] })).toBe(3);
  });
  it("gives everything back, and a version above 5 is refused", () => {
    const d = doc({ claims: [coffee, withDoc], budgets: [budget("dining"), budget("leisure")], recurring: [pass("leisure")] });
    expect(parseBackup(buildBackup(d, NOW), TODAY)).toEqual(d);
    for (const v of [3, 4, 5]) expect(readDoc({ ...d, version: v }, TODAY)).toEqual(d);
    expect(() => readDoc({ ...d, version: 6 }, TODAY)).toThrow(/newer/);
  });
});

describe("a device whose app is older", () => {
  const phone = doc({ claims: [coffee, market], budgets: [budget("dining")], recurring: [pass("leisure")] });
  it("would have filed the expense under Other and lost the rest, had it been given the backup, and its own changes would have brought the wrong family back", () => {
    const old = oldImport(doc(), JSON.stringify({ ...phone, version: 4 }));
    expect([old.claims.map((c) => c.category), old.budgets, old.recurring]).toEqual([["other", "groceries"], [], []]);
    const noted = doc({ claims: old.claims.map((c) => addNote(c, TODAY, "on the old one", NOW + 10)) });
    expect(importBackup(phone, noted).doc.claims.find((c) => c.id === "coffee")!.category).toBe("other");
  });
  it("so it refuses the backup; what it exports itself changes no family here", () => {
    expect(() => oldImport(doc(), buildBackup(phone, NOW))).toThrow("newer");
    const back = importBackup(phone, parseBackup(buildBackup(doc({ claims: [addNote(market, TODAY, "on the old one", NOW + 10)] }), NOW), TODAY));
    expect(back.doc.claims.map((c) => [c.id, c.category])).toEqual([["coffee", "dining"], ["market", "groceries"]]);
    expect([back.doc.budgets, back.doc.recurring, back.updated]).toEqual([phone.budgets, phone.recurring, 1]);
  });
  it("still reads the backups of someone who does not use the new families", () => {
    expect(oldImport(doc(), buildBackup(doc({ claims: [market], budgets: [budget("groceries")] }), NOW)).claims).toHaveLength(1);
  });
  it("two copies changed separately merge as for any family", () => {
    const moved = addNote({ ...coffee, category: "leisure", at: { kind: NOW + 20, seen: NOW + 20 }, mod: NOW + 20, log: [...coffee.log, { t: NOW + 20, text: "Expense edited" }] } as Claim, TODAY, "n", NOW + 21);
    const noted = addNote(coffee, TODAY, "elsewhere", NOW + 30);
    for (const [a, b] of [[moved, noted], [noted, moved]] as const) {
      const m = importBackup(doc({ claims: [a] }), doc({ claims: [b] })).doc.claims[0]!;
      expect([m.category, m.log.length]).toEqual(["leisure", 4]);
    }
  });
});

describe("the automatic copy and the emergency copy", () => {
  it("are version 5 too, and the copy is read back", async () => {
    const f = { content: buildBackup(doc({ claims: [coffee], budgets: [budget("dining")] }), NOW) };
    const handle = { name: "copy.json", getFile: async () => ({ text: async () => f.content }), createWritable: async () => { let t = ""; return { write: async (x: string) => { t += x; }, close: async () => { f.content = t; } }; } };
    const s = memoryStorage(doc({ claims: [market] }));
    const m = new FileMirror({ get: async () => handle, set: async () => undefined }, (d) => buildBackup(d, NOW), 0, undefined, (t) => absorbFile(s, t));
    await m.init(await s.load());
    expect(m.status.state).toBe("active");
    const written = JSON.parse(f.content);
    expect([written.version, written.claims.map((c: Claim) => c.category).sort(), written.budgets[0].scope]).toEqual([5, ["dining", "groceries"], "dining"]);

    const db = await openDatabase();
    await indexedDbStorage(db).save(doc({ claims: [market], recurring: [pass("leisure")] }), NOW);
    db.close();
    expect(JSON.parse(await rawDump()).version).toBe(5);
  });
});

describe("a window still open on the older app, on the same device", () => {
  it("is told to let go before the new one starts, so it can never save over the new families; what it was typing is kept", async () => {
    let letGo: (() => void) | undefined;
    const told: (number | null)[] = [];
    const old: Db = await openDatabase("stale", { steps: UPGRADE_STEPS.slice(0, 2), onBlocking: (conn, to) => { told.push(to); letGo = () => conn.close(); } });
    await indexedDbStorage(old).save(doc({ claims: [market] }), NOW);
    const onBlocked = vi.fn();
    const opening = openDatabase("stale", { onBlocked });
    await vi.waitFor(() => expect(onBlocked).toHaveBeenCalled());
    expect(told).toEqual([3]);
    await indexedDbStorage(old).save(doc({ claims: [claim({ id: "typed", items: [], mod: NOW })] }), NOW);
    letGo!();
    const db = await opening;
    const s = indexedDbStorage(db);
    await s.save(doc({ claims: [coffee], budgets: [budget("dining")], recurring: [pass("leisure")] }), NOW);
    await expect(openDatabase("stale", { steps: UPGRADE_STEPS.slice(0, 2) })).rejects.toBeInstanceOf(NewerDatabaseError);
    await expect(indexedDbStorage(old).save(doc({ claims: [market] }), NOW)).rejects.toThrow();
    const kept = await s.load();
    expect(kept.claims.map((c) => [c.id, c.category]).sort()).toEqual([["coffee", "dining"], ["market", "groceries"], ["typed", "gp"]]);
    expect([kept.budgets!.length, kept.recurring!.length]).toEqual([1, 1]);
  });
});
