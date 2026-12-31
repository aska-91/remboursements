import { describe, expect, it } from "vitest";
import { readDoc, upgradeClaim } from "../src/domain/data";
import { FileMirror, type FileHandleLike } from "../src/storage/fileMirror";
import { buildBackup, parseBackup } from "../src/export/json";
import { claim, item, TODAY } from "./fixtures";
import type { Doc } from "../src/domain/types";

const docOf = (...claims: ReturnType<typeof claim>[]): Doc => ({ version: 3, claims, budgets: [], recurring: [], deleted: {} });

describe("fields this version does not know (E1)", () => {
  it("are carried through reading, so an older window never wipes a newer field", () => {
    const stored = { ...claim({ id: "a" }), attachments: [{ name: "x.pdf" }], items: [{ ...item(), proofs: 2 }] };
    const back = upgradeClaim(stored) as unknown as Record<string, unknown>;
    expect(back.attachments).toEqual([{ name: "x.pdf" }]);
    expect((back.items as Record<string, unknown>[])[0]!.proofs).toBe(2);
    expect(readDoc({ version: 3, claims: [stored] }, TODAY).claims[0]).toMatchObject({ attachments: [{ name: "x.pdf" }] });
  });
  it("never lets a key like __proto__ through", () => {
    const polluted = JSON.parse('{"id":"p","__proto__":{"evil":1},"constructor":"x"}');
    const c = upgradeClaim(polluted) as unknown as Record<string, unknown>;
    expect(Object.getPrototypeOf(c)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).evil).toBeUndefined();
    expect(Object.hasOwn(c, "constructor")).toBe(false);
  });
});

describe("files made by hand or damaged (M1)", () => {
  const read = (c: object) => readDoc({ version: 3, claims: [{ id: "z", ...c }] }, TODAY).claims[0]!;
  it("a timestamp a date cannot show becomes 0 instead of breaking the display", () => {
    const c = read({ mod: 1e20, log: [{ t: 1e20, text: "x" }, { t: -5, text: "y" }] });
    expect(c.mod).toBe(0);
    expect(c.log.map((l) => l.t)).toEqual([0, 0]);
    expect(() => new Date(c.log[0]!.t).toISOString()).not.toThrow();
  });
  it("a category named like an inherited function falls back to Other", () => {
    expect(read({ category: "constructor" }).category).toBe("other");
    expect(read({ category: "toString" }).category).toBe("other");
    expect(structuredClone(read({ category: "constructor" }))).toBeTruthy();
  });
  it("negative and absurd amounts are bounded", () => {
    const c = read({ amount: -500, items: [{ id: "i", expected: -1, received: 1e300 }] });
    expect(c.amount).toBe(0);
    expect(c.items[0]!.expected).toBe(0);
    expect(c.items[0]!.received).toBeLessThanOrEqual(1_000_000_000_000);
  });
});

/** A file handle that keeps its text in memory. */
function fakeFile(text: string) {
  const h = {
    text,
    name: "backup.json",
    getFile: async () => ({ text: async () => h.text }),
    createWritable: async () => ({ write: async (d: string) => { h.text = d; }, close: async () => {} }),
  };
  return h as typeof h & FileHandleLike;
}
const store = (h: FileHandleLike) => ({ get: async () => h, set: async () => {} });

describe("the automatic file is read before it is written over (E2)", () => {
  const mine = docOf(claim({ id: "mine", mod: 5 }));
  const theirs = docOf(claim({ id: "theirs", mod: 6 }));
  const absorb = async (text: string): Promise<Doc> => ({ ...mine, claims: [...mine.claims, ...parseBackup(text, TODAY).claims] });

  it("keeps what another computer added to the shared file", async () => {
    const file = fakeFile(buildBackup(theirs, 1));
    const m = new FileMirror(store(file), (d) => buildBackup(d, 2), 0, () => 0, absorb);
    await m.init(mine);
    const ids = parseBackup(file.text, TODAY).claims.map((c) => c.id).sort();
    expect(ids).toEqual(["mine", "theirs"]);
  });
  it("leaves a file it cannot understand exactly as it is, and says so", async () => {
    const file = fakeFile("this is not a backup");
    const m = new FileMirror(store(file), (d) => buildBackup(d, 2), 0, () => 0, async (t) => parseBackup(t, TODAY));
    await m.init(mine);
    expect(file.text).toBe("this is not a backup");
    expect(m.status.state).toBe("error");
    m.schedule(mine);
    await m.flush();
    expect(file.text).toBe("this is not a backup"); // nothing is written while the file is in error
  });
  it("writes a new, empty file", async () => {
    const file = fakeFile("");
    const m = new FileMirror(store(file), (d) => buildBackup(d, 2), 0, () => 0, absorb);
    await m.init(mine);
    expect(parseBackup(file.text, TODAY).claims.map((c) => c.id)).toEqual(["mine"]);
    expect(m.status.state).toBe("active");
  });
});

describe("the file mirror under pressure (review of the integrity PR)", () => {
  const mine = docOf(claim({ id: "mine", mod: 5 }));
  const theirs = docOf(claim({ id: "theirs", mod: 6 }));
  const merge = (current: Doc) => async (text: string): Promise<Doc> => ({ ...current, claims: [...current.claims, ...parseBackup(text, TODAY).claims.filter((c) => !current.claims.some((x) => x.id === c.id))] });
  const ids = (text: string) => parseBackup(text, TODAY).claims.map((c) => c.id).sort();

  it("a change typed while the file is being read after a pause does not overwrite it first", async () => {
    const file = fakeFile(buildBackup(theirs, 1));
    // The file is slow to read.
    const slow = { ...file, getFile: async () => { await new Promise((r) => setTimeout(r, 30)); return file.getFile(); } } as unknown as typeof file;
    slow.createWritable = file.createWritable;
    const m = new FileMirror({ get: async () => slow, set: async () => {} }, (d) => buildBackup(d, 2), 5, () => 0, async (t) => merge(mine)(t));
    slow.queryPermission = async () => "prompt";
    slow.requestPermission = async () => "granted";
    await m.init(mine); // paused: waiting for permission
    expect(m.status.state).toBe("paused");
    const resuming = m.resume();
    m.schedule(docOf(...mine.claims, claim({ id: "typed-meanwhile" })));
    await resuming;
    await m.flush();
    await new Promise((r) => setTimeout(r, 30));
    expect(ids(file.text)).toContain("theirs");
  });
  it("after a resume, the old waiting document is not written again over the merged one", async () => {
    const file = fakeFile(buildBackup(theirs, 1));
    file.queryPermission = async () => "prompt";
    file.requestPermission = async () => "granted";
    const m = new FileMirror(store(file), (d) => buildBackup(d, 2), 0, () => 0, merge(mine));
    await m.init(mine);
    await m.resume();
    await m.flush();
    expect(ids(file.text)).toEqual(["mine", "theirs"]);
  });
  it("every write keeps what another computer added meanwhile", async () => {
    const file = fakeFile(buildBackup(mine, 1));
    const m = new FileMirror(store(file), (d) => buildBackup(d, 2), 0, () => 0, merge(mine));
    await m.init(mine);
    file.text = buildBackup(docOf(...mine.claims, claim({ id: "from-b" })), 3); // the other computer wrote
    m.schedule(mine);
    await m.flush();
    expect(ids(file.text)).toEqual(["from-b", "mine"]);
  });
  it("a link that fails to read does not make init reject, and leaves the file alone", async () => {
    const file = fakeFile("kept");
    file.queryPermission = async () => { throw new Error("drive offline"); };
    const m = new FileMirror(store(file), (d) => buildBackup(d, 2), 0, () => 0, merge(mine));
    await expect(m.init(mine)).resolves.toBeUndefined();
    expect(m.status.state).toBe("error");
    expect(file.text).toBe("kept");
  });
});

describe("reading a linked file into the stored data", () => {
  it("does not bring back an expense deleted here when an old file still has it", async () => {
    const { absorbFile } = await import("../src/storage/startup");
    const { memoryStorage } = await import("../src/storage/memory");
    const old = docOf(claim({ id: "gone", mod: 1 }));
    const file = buildBackup(old, 1);
    const storage = memoryStorage({ ...docOf(), deleted: { gone: 10 } });
    const merged = await absorbFile(storage, file);
    expect(merged.claims.map((c) => c.id)).not.toContain("gone");
  });
  it("refuses a file exported from the demo", async () => {
    const { absorbFile } = await import("../src/storage/startup");
    const { memoryStorage } = await import("../src/storage/memory");
    await expect(absorbFile(memoryStorage(), buildBackup(docOf(claim({ id: "d" })), 1, true))).rejects.toThrow();
  });
});
