import { describe, expect, it } from "vitest";
import { mergeDocs, readDoc, upgradeClaim } from "../src/domain/data";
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
    expect(c.items[0]!.received).toBe(1_000_000_000); // the most the form accepts: it can still be edited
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

describe("resuming on a file that cannot be read (D1)", () => {
  const mine = docOf(claim({ id: "mine", mod: 5 }));
  const paused = async (file: ReturnType<typeof fakeFile>, absorb = async (t: string) => parseBackup(t, TODAY)) => {
    file.queryPermission = async () => "prompt";
    file.requestPermission = async () => "granted";
    const m = new FileMirror(store(file), (d) => buildBackup(d, 2), 0, () => 0, absorb);
    await m.init(mine);
    expect(m.status.state).toBe("paused");
    return m;
  };
  it("stays in error, never active, and leaves the file alone", async () => {
    const file = fakeFile("damaged");
    const m = await paused(file);
    const seen: string[] = [];
    m.subscribe((s) => seen.push(s.state));
    await m.resume();
    expect(m.status.state).toBe("error");
    expect(seen).not.toContain("active");
    m.schedule(mine);
    await m.flush();
    expect(file.text).toBe("damaged");
  });
  it("stays paused when the browser gives no answer, and recovers later", async () => {
    const file = fakeFile("");
    const m = await paused(file);
    file.requestPermission = async () => { throw new DOMException("no gesture", "SecurityError"); };
    await expect(m.resume()).resolves.toBeUndefined();
    expect(m.status.state).toBe("paused");
    file.requestPermission = async () => "granted";
    await m.resume();
    expect(m.status.state).toBe("active");
    expect(parseBackup(file.text, TODAY).claims.map((c) => c.id)).toEqual(["mine"]);
  });
  it("what was typed while the file was read is written too", async () => {
    const file = fakeFile("");
    const typed = docOf(...mine.claims, claim({ id: "typed" }));
    // As in the app: what was typed is stored, and the file is merged into it.
    const m = await paused(file, async (t) => mergeDocs(typed, parseBackup(t, TODAY)));
    const getFile = file.getFile;
    file.getFile = async () => { m.schedule(typed); file.getFile = getFile; return getFile(); };
    await m.resume();
    await m.flush();
    expect(parseBackup(file.text, TODAY).claims.map((c) => c.id)).toContain("typed");
  });
});

describe("what the linked file brings is announced (D3)", () => {
  const theirs = docOf(claim({ id: "theirs", mod: 6 }));
  it("at start, on resume and at each write; what came before anyone listened is given at once", async () => {
    const file = fakeFile(buildBackup(theirs, 1));
    const m = new FileMirror(store(file), (d) => buildBackup(d, 2), 0, () => 0, async (t) => parseBackup(t, TODAY));
    await m.init(docOf());
    const seen: string[][] = [];
    m.onAbsorbed((d) => seen.push(d.claims.map((c) => c.id)));
    expect(seen).toEqual([["theirs"]]);
    file.text = buildBackup(docOf(claim({ id: "later" })), 3);
    m.schedule(docOf());
    await m.flush();
    expect(seen.at(-1)).toEqual(["later"]);
  });
});

describe("a drive that does not answer (S2)", () => {
  it("flush gives up after its limit, and the late answer no longer changes anything once unlinked", async () => {
    const file = fakeFile("");
    const m = new FileMirror(store(file), (d) => buildBackup(d, 2), 0, () => 0, async (t) => parseBackup(t, TODAY));
    await m.init(docOf());
    let answer!: () => void;
    file.getFile = () => new Promise((r) => { answer = () => r({ text: async () => "damaged" }); }) as never;
    m.schedule(docOf(claim({ id: "x" })));
    const t0 = Date.now();
    expect(await m.flush(40)).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1000);
    await m.disable();
    answer();
    await new Promise((r) => setTimeout(r, 5));
    expect(m.status.state).toBe("off");
  });
});

describe("a disk that never answers (review of PR 18)", () => {
  const mine = docOf(claim({ id: "mine", mod: 5 }));
  const absorb = async (t: string) => parseBackup(t, TODAY);
  const silent = () => ({ ...fakeFile(""), name: "silent.json", getFile: () => new Promise(() => {}) }) as unknown as FileHandleLike;
  const mirror = (h?: FileHandleLike) => new FileMirror(h ? store(h) : { get: async () => undefined, set: async () => {} }, (d) => buildBackup(d, 2), 0, () => 7, absorb, 30);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("is reported in error, never as a copy, and does not block the file chosen next", async () => {
    const m = mirror(silent());
    const seen: string[] = [];
    m.subscribe((s) => seen.push(s.state));
    await m.init(mine);
    expect(m.status).toEqual({ state: "error", fileName: "silent.json" });
    const good = fakeFile("");
    await m.enable(good);
    expect(m.status).toEqual({ state: "starting", fileName: "backup.json" }); // linked, but still empty
    m.schedule(mine);
    await m.flush();
    expect(parseBackup(good.text, TODAY).claims.map((c) => c.id)).toEqual(["mine"]);
    expect(m.status).toEqual({ state: "active", fileName: "backup.json", lastSaved: 7 });
    expect(seen.filter((s) => s === "active")).toHaveLength(1);
  });
  it("in the middle of a write: another file can be chosen at once, and the old write never touches it nor the status", async () => {
    const first = fakeFile("");
    const m = mirror();
    await m.enable(first);
    m.schedule(mine);
    await m.flush();
    let answer!: () => void;
    first.createWritable = () => new Promise((r) => { answer = () => r({ write: async (d: string) => { first.text = d; }, close: async () => {} }); });
    const before = first.text;
    m.schedule(docOf(claim({ id: "stuck" })));
    await wait(5);
    const second = fakeFile("");
    await m.enable(second);
    m.schedule(docOf(claim({ id: "second" })));
    await m.flush();
    expect(parseBackup(second.text, TODAY).claims.map((c) => c.id)).toEqual(["second"]);
    answer();
    await wait(40);
    expect(first.text).toBe(before);
    expect(parseBackup(second.text, TODAY).claims.map((c) => c.id)).toEqual(["second"]);
    expect(m.status.state).toBe("active");
  });
  it("only slow: the error goes away by itself once the drive answers", async () => {
    const file = fakeFile("");
    let answer!: () => void;
    const getFile = file.getFile;
    file.getFile = () => new Promise((r) => { answer = () => { file.getFile = getFile; r({ text: async () => file.text }); }; });
    const m = mirror(file);
    await m.init(mine);
    expect(m.status.state).toBe("error");
    expect(file.text).toBe("");
    answer();
    await wait(20);
    expect(m.status.state).toBe("active");
    expect(parseBackup(file.text, TODAY).claims.map((c) => c.id)).toEqual(["mine"]);
  });
});

describe("a slow disk (second review of PR 18)", () => {
  const mine = docOf(claim({ id: "mine", mod: 5 }));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  type Step = "read" | "open" | "write" | "close";
  /** A real file (what is written only shows once closed) whose chosen steps take `ms`, counting each of them. */
  function slowFile(text: string, slow: Step[], ms: number) {
    const did: Record<Step, number> = { read: 0, open: 0, write: 0, close: 0 };
    const go = async (s: Step) => { did[s]++; if (slow.includes(s)) await wait(ms); };
    const h = {
      name: "backup.json", text, did,
      getFile: async () => ({ text: async () => { await go("read"); return h.text; } }),
      createWritable: async () => {
        await go("open");
        let buf = "";
        return { write: async (d: string) => { await go("write"); buf = d; }, close: async () => { await go("close"); h.text = buf; }, abort: async () => {} };
      },
    };
    return h as typeof h & FileHandleLike;
  }
  /** Like the app: what is read in the file is merged into the data, which `change` modifies. */
  let app: Doc = mine;
  const mirror = (h: FileHandleLike) => { app = mine; return new FileMirror(store(h), (d) => buildBackup(d, 2), 0, () => 7, async (t) => (app = mergeDocs(app, parseBackup(t, TODAY))), 20); };
  const change = (m: FileMirror, d: Doc) => { app = mergeDocs(app, d); m.schedule(app); };
  const ids = (f: { text: string }) => parseBackup(f.text, TODAY).claims.map((c) => c.id);

  it.each<[string, Step[]]>([["read", ["read"]], ["open", ["open"]], ["write", ["write"]], ["close", ["close"]], ["every step", ["read", "open", "write", "close"]]])(
    "%s slower than the limit: said, then written once, and active", async (_name, slow) => {
      const file = slowFile(buildBackup(mine, 1), slow, 60);
      const m = mirror(file);
      const seen: string[] = [];
      m.subscribe((s) => { if (seen.at(-1) !== s.state) seen.push(s.state); });
      await m.init(mine);
      expect(m.initialized).toBe(true); // the start is not held
      expect(m.status.state).toBe("error");
      await wait(400);
      expect(m.status).toEqual({ state: "active", fileName: "backup.json", lastSaved: 7 });
      expect(file.did).toEqual({ read: 1, open: 1, write: 1, close: 1 }); // never started again
      expect(seen.at(-1)).toBe("active");
      expect(ids(file)).toEqual(["mine"]);
    });
  it("what is changed while waiting is written once the disk has answered", async () => {
    const file = slowFile("", ["close"], 60);
    const m = mirror(file);
    await m.init(mine);
    expect(m.status.state).toBe("error");
    change(m, docOf(claim({ id: "two" })));
    change(m, docOf(claim({ id: "three" })));
    await wait(300);
    expect(ids(file).sort()).toEqual(["mine", "three", "two"]);
    expect(file.did.close).toBe(2);
    expect(m.status.state).toBe("active");
  });
  it("stopping during a slow write also writes what changed meanwhile; what could not be written is said", async () => {
    const file = slowFile("", ["close"], 60);
    const m = mirror(file);
    await m.init(mine);
    change(m, docOf(claim({ id: "b" })));
    change(m, docOf(claim({ id: "c" })));
    expect(await m.flush(2000)).toBe(true);
    await m.disable();
    expect(ids(file).sort()).toEqual(["b", "c", "mine"]);
    const stuck = slowFile("", ["close"], 5000);
    const n = mirror(stuck);
    await n.init(mine);
    change(n, docOf(claim({ id: "b" })));
    expect(await n.flush(50)).toBe(false);
    await n.disable();
    // Several changes in a row, on a disk that answers in time.
    const quick = slowFile("", ["write"], 10);
    const q = mirror(quick);
    await q.init(mine);
    for (const id of ["d", "e", "f"]) { change(q, docOf(claim({ id }))); await wait(4); }
    expect(await q.flush(2000)).toBe(true);
    expect(ids(quick).sort()).toEqual(["d", "e", "f", "mine"]);
    // A file that refuses to be written.
    const gone = slowFile("", [], 0);
    const g = mirror(gone);
    await g.init(mine);
    gone.createWritable = async () => { throw new DOMException("gone", "NotFoundError"); };
    change(g, docOf(claim({ id: "b" })));
    expect(await g.flush(2000)).toBe(false);
  });
  it("a late failure stays an error, without trying again", async () => {
    const file = slowFile("", [], 0);
    let opened = 0;
    file.createWritable = async () => { opened++; await wait(50); throw new DOMException("gone", "NotFoundError"); };
    const m = mirror(file);
    await m.init(mine);
    await wait(200);
    expect([m.status.state, opened]).toEqual(["error", 1]);
  });
  it("the same file chosen again while an older write is closing: the older content does not stay", async () => {
    const file = slowFile("", [], 0);
    const m = mirror(file);
    await m.enable(file);
    let finish!: () => void;
    const open = file.createWritable;
    file.createWritable = async () => { let buf = ""; return { write: async (d: string) => { buf = d; }, close: () => new Promise<void>((r) => { finish = () => { file.text = buf; r(); }; }), abort: async () => {} }; };
    change(m, docOf(claim({ id: "c", label: "old", mod: 5 })));
    await wait(40);
    expect(m.status.state).toBe("error");
    file.createWritable = open;
    const again = Object.assign(Object.create(file) as typeof file, { name: "backup.json" }); // another handle to the same file
    await m.enable(again);
    change(m, docOf(claim({ id: "c", label: "new", mod: 9 })));
    await m.flush();
    expect(parseBackup(file.text, TODAY).claims.find((c) => c.id === "c")!.label).toBe("new");
    finish();
    expect(parseBackup(file.text, TODAY).claims.find((c) => c.id === "c")!.label).toBe("old"); // really replaced, as a disk would
    await wait(60);
    expect(parseBackup(file.text, TODAY).claims.find((c) => c.id === "c")!.label).toBe("new");
    expect(m.status.state).toBe("active");
  });
});

describe("no IndexedDB (D7)", () => {
  it("the automatic copy to a file still works, and brings back what the file holds", async () => {
    const { openStorage } = await import("../src/storage/startup");
    expect(typeof indexedDB).toBe("undefined");
    const opened = await openStorage();
    expect(opened.persistent).toBe(false);
    expect(opened.mirror?.initialized).toBe(true);
    const file = fakeFile(buildBackup(docOf(claim({ id: "in-file" })), 1));
    await opened.mirror!.enable(file);
    opened.mirror!.schedule(await opened.storage.save(docOf(claim({ id: "typed" }))));
    await opened.mirror!.flush();
    expect(parseBackup(file.text, TODAY).claims.map((c) => c.id).sort()).toEqual(["in-file", "typed"]);
    expect((await opened.storage.load()).claims).toHaveLength(2);
  });
});
