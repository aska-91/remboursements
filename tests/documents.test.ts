import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import * as A from "../src/domain/actions";
import * as D from "../src/domain/documents";
import { readDoc, importBackup, mergeDocs } from "../src/domain/data";
import { settleDoc } from "../src/domain/data";
import { downloadName, looksLike } from "../src/domain/fileTypes";
import { fromBase64, toBase64 } from "../src/domain/base64";
import { entryTouches } from "../src/domain/messages";
import { claimStatus, isClosed } from "../src/domain/status";
import { matchesSearch } from "../src/domain/list";
import { buildBackup, parseBackup } from "../src/export/json";
import { addFiles, holdsFiles, restoreFiles, readFile, splitFiles, splitInParts } from "../src/export/attachments";
import { buildCsv } from "../src/export/csv";
import { indexedDbStorage, openDatabase } from "../src/storage/indexedDb";
import { memoryStorage } from "../src/storage/memory";
import { absorbFile } from "../src/storage/startup";
import { FileMirror } from "../src/storage/fileMirror";
import type { Storage } from "../src/storage/Storage";
import type { Claim, Doc } from "../src/domain/types";
import { applyLang } from "../src/ui/strings";
import { NOW, TODAY, claim, item, shop } from "./fixtures";

const doc = (claims: Claim[], deleted: Doc["deleted"] = {}): Doc => ({ version: 3, claims, budgets: [], recurring: [], deleted });
const one = (a: Claim, b: Claim) => {
  const m = mergeDocs(doc([a]), doc([b])).claims[0]!;
  expect(mergeDocs(doc([b]), doc([a])).claims[0], "the order of the two copies").toEqual(m);
  expect(mergeDocs(doc([m]), doc([a])).claims[0], "a second time").toEqual(m);
  expect(mergeDocs(doc([m]), doc([b])).claims[0], "a second time").toEqual(m);
  return m;
};
const labels = (c: Claim) => (c.docs ?? []).map((d) => `${d.label}${d.sent ? " *" : ""}`).sort();
const names = (c: Claim) => (c.attachments ?? []).map((f) => f.name).sort();
const file = (id: string, name = `${id}.pdf`) => ({ id, name, mime: "application/pdf", size: 5 });
const PDF = new TextEncoder().encode("%PDF-").buffer as ArrayBuffer;
/** An expense with two entries and a file, known to both devices. */
const base = () => {
  let c = claim({ id: "c", mod: NOW, log: [{ t: NOW, text: "Expense created" }] });
  c = D.addDoc(c, "Care sheet", NOW + 1);
  c = D.addDoc(c, "Invoice", NOW + 2);
  return D.addAttachment(c, { ...file("f"), docId: c.docs![0]!.id }, NOW + 3);
};
const id = (c: Claim, label: string) => c.docs!.find((d) => d.label === label)!.id;

describe("the checklist and the files of an expense", () => {
  it("each action changes only what it says, and is in the journal", () => {
    let c = base();
    const sheet = id(c, "Care sheet");
    c = D.setDocSent(c, sheet, true, TODAY, NOW + 4);
    c = D.renameDoc(c, sheet, "  Care \u202e sheet   2 ", NOW + 5);
    c = D.setDocSent(c, sheet, false, TODAY, NOW + 6);
    c = D.linkAttachment(c, "f", id(c, "Invoice"), NOW + 7);
    c = D.removeDoc(c, sheet, NOW + 8);
    c = D.removeAttachment(c, "f", NOW + 9);
    expect(c.log.slice(1).map((l) => l.text)).toEqual([
      "Document added to the checklist: Care sheet", "Document added to the checklist: Invoice", "File attached: f.pdf",
      "Document sent on 15/06/2026: Care sheet", "Document renamed: Care sheet → Care sheet 2", "Document no longer marked as sent: Care sheet 2",
      "File filed under Invoice: f.pdf", "Document removed from the checklist: Care sheet 2", "File deleted: f.pdf",
    ]);
    expect([labels(c), c.attachments]).toEqual([["Invoice"], []]);
    const { docs: _d, attachments: _f, log: _l, mod: _m, at: _a, ...rest } = c;
    const { docs: _d2, attachments: _f2, log: _l2, mod: _m2, at: _a2, ...was } = base();
    expect({ ...rest, items: [] }).toEqual({ ...was, items: [] });
  });
  it("does nothing when another window removed it meanwhile, or when nothing changes", () => {
    const c = base();
    for (const same of [D.removeDoc(c, "x", 1), D.renameDoc(c, "x", "y", 1), D.setDocSent(c, "x", true, TODAY, 1), D.removeAttachment(c, "x", 1), D.linkAttachment(c, "f", "x", 1), D.linkAttachment(c, "x", "", 1),
      D.renameDoc(c, id(c, "Invoice"), "Invoice", 1), D.setDocSent(c, id(c, "Invoice"), false, TODAY, 1)]) expect(same).toBe(c);
  });
  it.each(["en", "fr"] as const)("the journal says it in the language of the app, without special spaces, and no part of the expense is dated by it (%s)", (lang) => {
    applyLang(lang, false);
    try {
      let c = base();
      const first = c.docs![0]!.id;
      c = D.setDocSent(c, first, true, TODAY, NOW + 4);
      c = D.setDocSent(c, first, false, TODAY, NOW + 5);
      c = D.renameDoc(c, first, "Sent to the insurance", NOW + 6);
      c = D.linkAttachment(c, "f", "", NOW + 7);
      c = D.linkAttachment(c, "f", first, NOW + 8);
      c = D.removeAttachment(D.removeDoc(c, first, NOW + 9), "f", NOW + 10);
      expect(c.log).toHaveLength(11);
      for (const l of c.log.slice(1)) {
        expect(l.text).not.toMatch(/[\u00a0\u202f]/);
        expect(entryTouches(l.text)).toEqual({ info: [], lines: [] });
      }
    } finally { applyLang("en", false); }
  });
  it("offers names by type, never adds one", () => {
    expect([D.suggestionKind("gp"), D.suggestionKind("item_return"), D.suggestionKind("travel"), D.suggestionKind("purchase")]).toEqual(["health", "returns", "others", "others"]);
    const c = A.createClaim({ ...A.copyInput(claim(), TODAY) }, NOW);
    expect("docs" in c || "attachments" in c).toBe(false);
    const d = A.createClaim({ ...A.copyInput(claim(), TODAY), docLabels: ["Invoice", " "] }, NOW);
    expect(d.docs).toEqual([{ id: d.docs![0]!.id, label: "Invoice", sent: false, sentDate: "" }]);
    expect(A.copyInput(d, TODAY)).not.toHaveProperty("docLabels");
  });
  it("keeps names harmless", () => {
    expect(D.cleanFileName("../../a\u202efdp.exe\u0000")).toBe("_.._a fdp.exe");
    expect(D.cleanFileName(`${"x".repeat(300)}.pdf`)).toHaveLength(120);
    expect(D.cleanFileName(`${"x".repeat(300)}.pdf`)).toMatch(/\.pdf$/);
    expect(D.cleanFileName("")).toBe("file");
    expect(D.cleanLabel("a".repeat(79) + "😀")).toBe("a".repeat(79));
    expect([downloadName("a.exe", "image/jpeg"), downloadName("a.JPEG", "image/jpeg"), downloadName("a", "application/pdf")]).toEqual(["a.exe.jpg", "a.JPEG", "a.pdf"]);
  });
});

describe("documents change nothing else", () => {
  const withAll = (c: Claim): Claim => ({ ...c, docs: [{ id: "d", label: "Care sheet", sent: false, sentDate: "" }], attachments: [{ ...file("f"), addedAt: NOW, docId: "" }] });
  it("no status, right to archive, total, alert or reminder looks at them", async () => {
    const { buildDemoDoc } = await import("../src/demo/demoData");
    const { buildAlerts } = await import("../src/domain/alerts");
    const { datedReminders } = await import("../src/domain/reminders");
    const { summary } = await import("../src/domain/totals");
    const plain = buildDemoDoc(TODAY).claims.map(({ docs: _d, attachments: _a, ...c }) => c as Claim);
    const full = plain.map(withAll);
    const strip = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === "docs" || k === "attachments" ? undefined : v)));
    expect(full.map((c) => [claimStatus(c, TODAY), isClosed(c, TODAY)])).toEqual(plain.map((c) => [claimStatus(c, TODAY), isClosed(c, TODAY)]));
    expect(strip(buildAlerts(full, TODAY))).toEqual(strip(buildAlerts(plain, TODAY)));
    expect(datedReminders(full, TODAY)).toEqual(datedReminders(plain, TODAY));
    expect(summary(full, TODAY)).toEqual(summary(plain, TODAY));
  });
  it("an expense without any is read and stored exactly as before", () => {
    const c = claim({ id: "a", mod: NOW });
    expect(JSON.stringify(readDoc(doc([c]), TODAY).claims[0])).not.toMatch(/docs|attachments/);
    expect(JSON.stringify(one(A.addNote(c, TODAY, "x", NOW + 1), A.addNote(c, TODAY, "y", NOW + 2)))).not.toMatch(/docs|attachments/);
  });
  it("the search finds their names", () => {
    const c = base();
    expect(["care SHEET", "f.pdf", "invoice"].every((q) => matchesSearch(c, q))).toBe(true);
    const { log: _l, ...rest } = c;
    expect(matchesSearch({ ...rest, log: [] }, "care sheet")).toBe(true);
  });
  it("three columns at the very end of the exports", () => {
    const c = D.setDocSent(base(), base().docs![0]!.id, true, TODAY, NOW + 5);
    const sent = D.setDocSent(c, c.docs![0]!.id, true, TODAY, NOW + 5);
    const rows = buildCsv([sent, claim({ id: "z" })], TODAY).split("\r\n");
    expect(rows[0]!.split(";").slice(-3)).toEqual(["Documents", "Documents sent", "Attached files"]);
    expect(rows.slice(1).filter(Boolean).map((r) => r.split(";").slice(-3).join()).sort()).toEqual(["0,0,0", "2,1,1"]);
  });
});

describe("merging two devices", () => {
  it("keeps what each one added, ticked, renamed and removed", () => {
    const s = base();
    const a = D.addDoc(D.setDocSent(s, id(s, "Care sheet"), true, TODAY, NOW + 10), "Prescription", NOW + 11);
    const b = D.addAttachment(D.renameDoc(D.removeDoc(s, id(s, "Invoice"), NOW + 20), id(s, "Care sheet"), "Care form", NOW + 21), file("g"), NOW + 22);
    const m = one(a, b);
    expect(labels(m)).toEqual(["Care form *", "Prescription"]);
    expect(names(m)).toEqual(["f.pdf", "g.pdf"]);
    expect(importBackup(doc([a]), doc([b])).toCheck).toEqual([]);
  });
  it("what was removed stays removed, unless the other device changed it since: then it comes back, to check", () => {
    const s = base();
    const gone = D.removeDoc(D.removeAttachment(s, "f", NOW + 10), id(s, "Care sheet"), NOW + 11);
    const other = A.addNote(s, TODAY, "x", NOW + 20);
    expect([labels(one(gone, other)), names(one(gone, other))]).toEqual([["Invoice"], []]);
    const ticked = D.setDocSent(s, id(s, "Care sheet"), true, TODAY, NOW + 20);
    expect(labels(one(gone, ticked))).toEqual(["Care sheet *", "Invoice"]);
    expect(importBackup(doc([gone]), doc([ticked])).toCheck).toHaveLength(1);
  });
  it("everything removed on one side does not come back from a copy made before", () => {
    const s = base();
    const empty = D.removeAttachment(s.docs!.reduce((c, d, k) => D.removeDoc(c, d.id, NOW + 10 + k), s), "f", NOW + 20);
    expect(one(empty, s)).toMatchObject({ docs: [], attachments: [] });
  });
  it("the same entry changed on both sides: the latest wins, and the expense is to check", () => {
    const s = base();
    const a = D.renameDoc(s, id(s, "Invoice"), "Bill", NOW + 10), b = D.renameDoc(s, id(s, "Invoice"), "Receipt", NOW + 20);
    expect(labels(one(a, b))).toEqual(["Care sheet", "Receipt"]);
    expect(importBackup(doc([a]), doc([b])).toCheck).toHaveLength(1);
  });
  it("fields of a later version are kept on entries and files", () => {
    const s = base();
    const plus = { ...s, docs: s.docs!.map((d) => ({ ...d, color: "red" })), attachments: s.attachments!.map((f) => ({ ...f, pages: 3 })) };
    const m = one(readDoc(JSON.parse(JSON.stringify(doc([plus]))), TODAY).claims[0]!, A.addNote(s, TODAY, "x", NOW + 9));
    expect([m.docs![0], m.attachments![0]]).toMatchObject([{ color: "red" }, { pages: 3 }]);
  });
  it("any two copies: same result in any order, nothing added is lost, nothing removed comes back unless changed", () => {
    let seed = 7;
    const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let n = 0; n < 1500; n++) {
      // Names differ on each side: the same one added on both in the same millisecond would be one and the same journal entry.
      const live = (start: Claim, on = "") => {
        let c = start;
        for (let k = 0; k < Math.floor(r() * 6); k++) {
          const now = c.mod + 1 + Math.floor(r() * 4);
          const d = c.docs![Math.floor(r() * c.docs!.length)]?.id ?? "", f = c.attachments![Math.floor(r() * c.attachments!.length)]?.id ?? "";
          const steps = [() => D.addDoc(c, `n${on}${Math.floor(r() * 3)}`, now), () => D.renameDoc(c, d, `r${Math.floor(r() * 3)}`, now), () => D.removeDoc(c, d, now), () => D.setDocSent(c, d, r() < 0.6, TODAY, now),
            () => D.addAttachment(c, file(`f${Math.floor(r() * 1e9)}`), now), () => D.removeAttachment(c, f, now), () => D.linkAttachment(c, f, d, now), () => A.recordReceipt(c, c.items[0]!.id, 100, TODAY, false, now)];
          c = steps[Math.floor(r() * steps.length)]!();
        }
        return c;
      };
      const s = live(base()), a = live(s, "a"), b = live(s, "b"), m = one(a, b);
      const was = new Set([...s.docs!, ...s.attachments!].map((x) => x.id));
      const all = new Set([...m.docs!, ...m.attachments!].map((x) => x.id));
      for (const side of [a, b]) for (const x of [...side.docs!, ...side.attachments!]) if (!was.has(x.id)) expect(all.has(x.id), `added, draw ${n}`).toBe(true);
      const kept = [a, b].map((c) => new Map([...c.docs!, ...c.attachments!].map((x) => [x.id, JSON.stringify(x)])));
      for (const x of [...s.docs!, ...s.attachments!]) {
        const left = kept.map((k) => k.get(x.id));
        if (left.every(Boolean)) expect(all.has(x.id)).toBe(true);
        else if (left.every((y) => !y || y === JSON.stringify(x))) expect(all.has(x.id), `removed, draw ${n}`).toBe(false);
      }
    }
  });
  it("times from a wrong clock are put right like the others", () => {
    const far = Date.UTC(2099, 0, 1);
    const c = D.addAttachment(D.addDoc(claim({ id: "c", mod: NOW }), "x", far), file("f"), far + 1);
    const s = settleDoc(doc([c]), NOW).claims[0]!;
    for (const t of [s.docs![0]!.mod!, s.attachments![0]!.mod!, s.attachments![0]!.addedAt, s.mod]) expect(t).toBeLessThan(NOW + 400 * 86_400_000);
    expect(s.log.some((l) => l.t === s.docs![0]!.mod)).toBe(true);
  });
});

describe("reading a damaged or hostile file", () => {
  it("keeps what makes sense, and invents nothing", () => {
    const raw = {
      ...claim({ id: "a" }),
      docs: [null, 5, { label: "no id" }, { id: "__proto__", label: "x" }, { id: "1", label: "  ok\u0000 " + "x".repeat(900), sent: "yes", sentDate: "2026-01-01" }, { id: "1", label: "twice" }, { id: "2", label: 7, sent: true, sentDate: "rubbish", mod: "x" }],
      attachments: [{ id: "f", name: "../../x.pdf", mime: "text/html<script>", size: -4, addedAt: "x" }, { id: "g", name: "g", mime: "application/pdf", size: 1e12, addedAt: 1e99 }, "x"],
    };
    const c = readDoc({ version: 3, claims: [raw] }, TODAY).claims[0]!;
    expect(c.docs!.map((d) => [d.id, d.label.length, d.sent, d.sentDate])).toEqual([["1", 80, false, ""], ["2", 1, true, ""]]);
    expect(c.attachments).toEqual([{ id: "f", name: "_.._x.pdf", mime: "application/octet-stream", size: 0, addedAt: 0, docId: "" }, expect.objectContaining({ id: "g", size: D.MAX_FILE_BYTES })]);
    for (const docs of ["x", {}, null]) expect(readDoc({ version: 3, claims: [{ ...claim({ id: "a" }), docs, attachments: docs }] }, TODAY).claims[0]).not.toHaveProperty("docs");
    const many = Array.from({ length: 5000 }, (_, k) => ({ id: `${k}`, label: "x" }));
    expect(readDoc({ version: 3, claims: [{ ...claim({ id: "a" }), docs: many }] }, TODAY).claims[0]!.docs).toHaveLength(D.MAX_LIST);
  });
});

describe("the files in a backup", () => {
  const named = (...ids: string[]) => ids.reduce((c, x, k) => D.addAttachment(c, file(x), NOW + 1 + k), claim({ id: "c", mod: NOW }));
  const withStored = async (...ids: string[]) => { const s = memoryStorage(); for (const x of ids) await s.files.put({ id: x, mime: "application/pdf", bytes: PDF, at: NOW }); return s; };
  it("only when asked for: the ordinary backup never holds their content", async () => {
    const d = doc([named("f")]);
    expect(buildBackup(d, NOW)).not.toContain("attachmentsBlobs");
    const made = await addFiles(buildBackup(d, NOW), d.claims, (await withStored("f")).files);
    expect(made).toMatchObject({ included: 1, missing: 0 });
    expect(buildBackup(d, NOW)).not.toContain(toBase64(new Uint8Array(PDF)));
  });
  it("go to another device and back, and the expenses read the same with or without them", async () => {
    const d = doc([named("f", "g")]);
    const { parts, included, missing } = await addFiles(buildBackup(d, NOW), d.claims, (await withStored("f")).files);
    expect([included, missing]).toEqual([1, 1]);
    const text = await new Blob(parts).text();
    expect(parseBackup(text, TODAY).claims).toEqual(parseBackup(buildBackup(d, NOW), TODAY).claims); // what a version without files reads
    const { text: light, files } = splitFiles(text);
    expect(light).not.toContain("JVBERi");
    const there = memoryStorage();
    const got = importBackup(doc([]), parseBackup(light, TODAY)).doc;
    expect(await restoreFiles(files!, got.claims, there.files, NOW)).toEqual({ added: 1, refused: 0, full: 0 });
    expect(new Uint8Array((await there.files.get("f"))!.bytes)).toEqual(new Uint8Array(PDF));
    expect(await restoreFiles(files!, got.claims, there.files, NOW)).toEqual({ added: 0, refused: 0, full: 0 }); // already here
  });
  it("refuses what is not what its description says, and never stores a file no expense names", async () => {
    const c = named("type", "size", "text", "first", "shape", "html", "own");
    const ok = toBase64(new Uint8Array(PDF));
    const files = JSON.parse(`{"type":{"mime":"image/png","data":"${ok}"},"size":{"mime":"application/pdf","data":"${ok}AAAA"},"text":{"mime":"application/pdf","data":"********"},
      "first":{"mime":"application/pdf","data":"AAAAAAA="},"shape":7,"html":{"mime":"text/html","data":"${ok}"},"stranger":{"mime":"application/pdf","data":"${ok}"},"__proto__":{"mime":"application/pdf","data":"${ok}"}}`);
    const s = memoryStorage();
    expect(await restoreFiles(files, [c], s.files, NOW)).toEqual({ added: 0, refused: 6, full: 0 });
    expect((await s.files.present(["type", "size", "text", "first", "shape", "html", "own", "stranger", "__proto__"])).size).toBe(0);
    expect(readFile(files, { ...file("toString"), addedAt: 0, docId: "" })).toBeNull();
  });
  it("an id in the file reused to replace what is here changes nothing", async () => {
    const s = await withStored("f");
    const other = toBase64(new TextEncoder().encode("%PDF!"));
    expect(await restoreFiles({ f: { mime: "application/pdf", data: other } }, [named("f")], s.files, NOW)).toEqual({ added: 0, refused: 0, full: 0 });
    expect(new Uint8Array((await s.files.get("f"))!.bytes)).toEqual(new Uint8Array(PDF));
  });
  it("says what could not be stored for lack of space, and keeps the rest", async () => {
    const s = memoryStorage();
    const put = s.files.put;
    s.files.put = async (f) => { if (f.id === "f") throw new DOMException("full", "QuotaExceededError"); return put(f); };
    const data = { mime: "application/pdf", data: toBase64(new Uint8Array(PDF)) };
    expect(await restoreFiles({ f: data, g: data }, [named("f", "g")], s.files, NOW)).toEqual({ added: 1, refused: 0, full: 1 });
  });
  it("anything else at that place is ignored", () => {
    for (const t of ['{"claims":[],"attachmentsBlobs":5}', '{"claims":[],"attachmentsBlobs":[1]}']) expect(splitFiles(t)).toEqual({ text: '{"claims":[]}', files: {} });
    for (const t of ["rubbish \"attachmentsBlobs\"", "[\"attachmentsBlobs\"]", "null"]) expect(splitFiles(t)).toEqual({ text: t, files: null });
  });
  it("base64 and first bytes", () => {
    const big = Uint8Array.from({ length: 100_001 }, (_, k) => (k * 7) % 256);
    expect(toBase64(big)).toBe(Buffer.from(big).toString("base64"));
    expect(new Uint8Array(fromBase64(toBase64(big)))).toEqual(big);
    const text = (s: string) => new TextEncoder().encode(s);
    expect([looksLike("application/pdf", text("\n\n%PDF-1")), looksLike("application/pdf", text("<html>")), looksLike("text/html", text("<html>")), looksLike("image/png", text("%PDF-"))]).toEqual([true, false, false, false]);
  });
});

describe("a device whose app is older and does not know documents", () => {
  const LISTS = ["docs", "attachments"];
  const hide = (d: Doc, as: (k: string) => string): Doc => ({ ...d, claims: d.claims.map((c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [as(k), v])) as unknown as Claim) });
  /** What the app did before documents: refuses a version above 3; else joins the journals, and carries the lists along without reading them. */
  const oldImport = (mine: Doc, text: string): Doc => {
    const raw = JSON.parse(text) as Doc & { version: number };
    if (raw.version > 3) throw new Error("newer version");
    const away = (k: string) => (LISTS.includes(k) ? `old_${k}` : k);
    return hide(importBackup(hide(mine, away), hide(raw, away)).doc, (k) => k.replace(/^old_/, ""));
  };
  const oldExport = (d: Doc) => JSON.stringify({ ...d, version: 3 });
  const phoneHas = (c: Claim) => doc([c]);

  const first = D.addAttachment(D.addDoc(claim({ id: "c", mod: NOW, log: [{ t: NOW, text: "Expense created" }] }), "Invoice", NOW + 1), file("f1"), NOW + 2);
  const phone = D.addDoc(D.addAttachment(first, file("f2"), NOW + 10), "Letter", NOW + 11);
  const pc = doc([A.addNote(first, TODAY, "later, on the computer", NOW + 20)]);

  it("would have made this one delete a file and a document for good, had it been given the backup", () => {
    const back = parseBackup(oldExport(oldImport(pc, JSON.stringify({ ...phoneHas(phone), version: 3 }))), TODAY);
    const lost = importBackup(phoneHas(phone), back);
    expect([names(lost.doc.claims[0]!), labels(lost.doc.claims[0]!)]).toEqual([["f1.pdf"], ["Invoice"]]);
    expect(lost.toCheck).toEqual([]);
  });
  it("so it refuses the backup, and what it exports itself takes nothing away", async () => {
    const s = memoryStorage();
    for (const id of ["f1", "f2"]) await s.files.put({ id, mime: "application/pdf", bytes: PDF, at: NOW });
    await s.save(phoneHas(phone), NOW + 50);
    expect(() => oldImport(pc, buildBackup(phoneHas(phone), NOW + 15))).toThrow("newer");
    const m = importBackup(phoneHas(phone), parseBackup(oldExport(pc), TODAY)).doc;
    await s.save(m, NOW + 50);
    const c = (await s.load()).claims[0]!;
    expect([names(c), labels(c)]).toEqual([["f1.pdf", "f2.pdf"], ["Invoice", "Letter"]]);
    expect(c.log.at(-1)!.text).toContain("later, on the computer");
    expect((await s.files.present(["f1", "f2"])).size).toBe(2);
  });
  it("still reads everything as long as no expense has documents, and the version stays 4 once one had", () => {
    const plain = doc([claim({ id: "a", mod: NOW })]);
    expect(JSON.parse(buildBackup(plain, NOW)).version).toBe(3);
    expect(oldImport(doc([]), buildBackup(plain, NOW)).claims).toHaveLength(1);
    const emptied = D.removeDoc(D.addDoc(plain.claims[0]!, "x", NOW + 1), "none", NOW + 2);
    for (const c of [phone, D.removeDoc(emptied, emptied.docs![0]!.id, NOW + 3)]) expect(JSON.parse(buildBackup(doc([c]), NOW)).version).toBe(4);
  });
  it("this version reads 3, 4 and 5 alike, and refuses 6", () => {
    const text = buildBackup(phoneHas(phone), NOW);
    expect(parseBackup(text, TODAY).claims).toEqual([phone]);
    for (const version of [3, 5]) expect(readDoc({ ...JSON.parse(text), version }, TODAY).claims).toEqual([phone]);
    expect(() => readDoc({ ...JSON.parse(text), version: 6 }, TODAY)).toThrow(/newer/);
  });
});

describe("the automatic copy and the attached files", () => {
  const linked = (content: string) => {
    const f = { content, writes: 0 };
    const handle = { name: "copy.json", getFile: async () => ({ text: async () => f.content }), createWritable: async () => { let t = ""; return { write: async (x: string) => { t += x; }, close: async () => { f.content = t; f.writes++; } }; } };
    return { f, handle };
  };
  const mirror = (s: Storage, handle: ReturnType<typeof linked>["handle"]) => new FileMirror({ get: async () => handle, set: async () => undefined }, (d) => buildBackup(d, NOW), 0, undefined, (t) => absorbFile(s, t));
  const mine = D.addAttachment(claim({ id: "c", mod: NOW }), file("f"), NOW + 1);
  it("two computers share it in version 4; a version it does not know is left as it is", async () => {
    const s = memoryStorage(doc([mine]));
    const { f, handle } = linked(buildBackup(doc([D.addDoc(mine, "Invoice", NOW + 5)]), NOW));
    const m = mirror(s, handle);
    await m.init(await s.load());
    expect(m.status.state).toBe("active");
    const written = JSON.parse(f.content);
    expect([written.version, written.claims[0].docs[0].label, "attachmentsBlobs" in written]).toEqual([4, "Invoice", false]);
    const later = linked(f.content.replace('"version": 4', '"version": 6'));
    const n = mirror(s, later.handle);
    await n.init(await s.load());
    expect([n.status, later.f.writes]).toEqual([{ state: "error", fileName: "copy.json", newer: true }, 0]);
  });
  it("never replaces a backup that holds files, whose copy would have none", async () => {
    const s = memoryStorage(doc([mine]));
    await s.files.put({ id: "f", mime: "application/pdf", bytes: PDF, at: NOW });
    const { parts } = await addFiles(buildBackup(doc([mine]), NOW), [mine], s.files);
    const { f, handle } = linked(await new Blob(parts).text());
    expect(holdsFiles(f.content)).toBe(true);
    const m = mirror(s, handle);
    await m.init(await s.load());
    expect([m.status.state, f.writes]).toEqual(["error", 0]);
  });
});

describe("files too heavy for one backup, or for the device", () => {
  it("are split in as few parts as their order allows, none lost", () => {
    const f = (id: string, size: number) => ({ id, size });
    expect(splitInParts([], 10)).toEqual([[]]);
    expect(splitInParts([f("a", 4), f("b", 6)], 10)).toEqual([["a", "b"]]);
    expect(splitInParts([f("a", 4), f("b", 7), f("c", 3), f("d", 1), f("e", 99)], 10)).toEqual([["a"], ["b", "c"], ["d"], ["e"]]);
  });
  it("each part is a complete backup, and importing them all brings every file back", async () => {
    const c = ["f", "g"].reduce((x, id, k) => D.addAttachment(x, file(id), NOW + 1 + k), claim({ id: "c", mod: NOW }));
    const [from, to] = [memoryStorage(), memoryStorage()];
    for (const id of ["f", "g"]) await from.files.put({ id, mime: "application/pdf", bytes: PDF, at: NOW });
    for (const [k, ids] of splitInParts(c.attachments!, 5).entries()) {
      const { parts, included } = await addFiles(buildBackup(doc([c]), NOW), [c], from.files, ids);
      expect(included).toBe(1);
      const { text, files } = splitFiles(await new Blob(parts).text());
      const got = await to.save(parseBackup(text, TODAY), NOW + 50);
      expect(got.claims).toEqual([c]);
      await restoreFiles(files!, got.claims, to.files, NOW);
      expect((await to.files.present(["f", "g"])).size).toBe(k + 1);
    }
  });
  it("an import leaves the same free space for the expenses as attaching does", async () => {
    const c = D.addAttachment(claim({ id: "c", mod: NOW }), file("f"), NOW + 1);
    const data = { f: { mime: "application/pdf", data: toBase64(new Uint8Array(PDF)) } };
    const s = memoryStorage();
    expect(await restoreFiles(data, [c], s.files, NOW, async () => D.FREE_RESERVE + 4)).toEqual({ added: 0, refused: 0, full: 1 });
    expect(await restoreFiles(data, [c], s.files, NOW, async () => D.FREE_RESERVE + 5)).toEqual({ added: 1, refused: 0, full: 0 });
  });
});

let n = 0;
const makes: [string, () => Promise<Storage>][] = [["IndexedDB", async () => indexedDbStorage(await openDatabase(`files-${++n}`))], ["memory", async () => memoryStorage()]];
describe.each(makes)("the content of the files on the device (%s)", (_name, make) => {
  const put = (s: Storage, id: string, at = NOW) => s.files.put({ id, mime: "application/pdf", bytes: PDF, at });
  const left = async (s: Storage) => [...(await s.files.present(["f", "g", "h"]))];
  const two = () => D.addAttachment(D.addAttachment(claim({ id: "c", mod: NOW }), file("f"), NOW + 1), file("g"), NOW + 2);

  it("goes with the file removed, and with the expense deleted; an old copy brings neither back", async () => {
    const s = await make();
    await put(s, "f"); await put(s, "g");
    const c = two();
    await s.save(doc([c]), NOW + 50);
    expect(await left(s)).toEqual(["f", "g"]);
    await s.save(doc([D.removeAttachment(c, "f", NOW + 10)]), NOW + 50);
    expect(await left(s)).toEqual(["g"]);
    await s.save(doc([c]), NOW + 50); // a window that had not seen it
    expect((await s.load()).claims[0]!.attachments!.map((f) => f.id)).toEqual(["g"]);
    await s.save(doc([], { c: NOW + 20 }), NOW + 50);
    expect(await left(s)).toEqual([]);
    const back = await s.save(doc([c]), NOW + 50);
    expect(back.claims).toEqual([]);
  });
  it("is not taken away by another expense that names the same file", async () => {
    const s = await make();
    await put(s, "f");
    const mine = D.addAttachment(claim({ id: "c", mod: NOW }), file("f"), NOW + 1);
    const thief = D.addAttachment(claim({ id: "x", mod: NOW }), file("f"), NOW + 1);
    await s.save(doc([mine, thief]), NOW + 50);
    await s.save(doc([], { x: NOW + 20 }), NOW + 50);
    expect(await left(s)).toEqual(["f"]);
  });
  it("is all gone after erasing everything", async () => {
    const s = await make();
    await put(s, "f"); await put(s, "h");
    await s.save(doc([two()]), NOW + 50);
    await s.erase();
    expect(await left(s)).toEqual([]);
  });
  it("what nothing names is swept after a day, never what an expense names, nor what was just added", async () => {
    const s = await make();
    const later = NOW + 3 * 86_400_000;
    await put(s, "f"); await put(s, "h"); await put(s, "g", later - 1000);
    await s.save(doc([D.addAttachment(claim({ id: "c", mod: NOW }), file("f"), NOW + 1)]), later);
    expect(await s.files.sweep(later)).toBe(1);
    expect(await left(s)).toEqual(["f", "g"]);
  });
  it("is not read with the expenses", async () => {
    const s = await make();
    await put(s, "f");
    const d = await s.save(doc([two(), shop({ items: [item()] })]), NOW + 50);
    expect(JSON.stringify([d, await s.load()])).not.toContain("bytes");
  });
});
