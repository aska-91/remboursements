import { describe, expect, it } from "vitest";
import * as A from "../src/domain/actions";
import { holdsAll, importBackup, mergeDocs, readDoc } from "../src/domain/data";
import { setLang } from "../src/domain/locale";
import { entryTouches, journal, readPayment } from "../src/domain/messages";
import { INFO_PARTS, sameFields } from "../src/domain/stamps";
import { generateDue } from "../src/domain/recurring";
import { claimStatus, outOfPocket } from "../src/domain/status";
import type { Budget, Claim, Doc, Item, Recurring } from "../src/domain/types";
import { memoryStorage } from "../src/storage/memory";
import { claim, item, NOW, shop, TODAY } from "./fixtures";

const doc = (claims: Claim[], deleted: Doc["deleted"] = {}, budgets: Budget[] = [], recurring: Recurring[] = []): Doc => ({ version: 3, claims, budgets, recurring, deleted });
const one = (a: Claim, b: Claim) => {
  const m = mergeDocs(doc([a]), doc([b])).claims[0]!;
  expect(mergeDocs(doc([b]), doc([a])).claims[0]).toEqual(m); // whichever device merges
  return m;
};
const texts = (c: Claim) => c.log.map((l) => l.text);

/** Two lines, 20 € and 9 € expected. */
const base = () => A.addNote(claim({ id: "c", amount: 3000, items: [item({ id: "ss", expected: 2000 }), item({ id: "mu", source: "mutuelle", expected: 900 })] }), TODAY, "start", NOW);

describe("two devices changed the same expense (D2)", () => {
  it("a payment recorded on one and a later note on the other are both kept", () => {
    const a = A.recordReceipt(base(), "ss", 2000, TODAY, false, NOW + 10);
    const b = A.addNote(base(), TODAY, "called them", NOW + 20);
    const m = one(a, b);
    expect(m.items.map((i) => i.received)).toEqual([2000, null]);
    expect(texts(m)).toEqual(expect.arrayContaining([...texts(a), ...texts(b)]));
    expect(m.log).toHaveLength(3);
    expect(m.mod).toBe(NOW + 20);
  });
  it("payments on different lines are both kept", () => {
    const a = A.recordReceipt(base(), "ss", 2000, TODAY, false, NOW + 10);
    const b = A.recordReceipt(base(), "mu", 900, TODAY, false, NOW + 20);
    expect(claimStatus(one(a, b), TODAY)).toBe("received");
  });
  it("the same line: a chase on one side does not lose the payment of the other; two different payments add up", () => {
    const paid = A.recordReceipt(base(), "ss", 1500, "2026-06-10", false, NOW + 10);
    expect(one(paid, A.recordChase(base(), "ss", TODAY, "", "2026-07-01", NOW + 20)).items[0]).toMatchObject({ received: 1500, receivedDate: "2026-06-10", due: "2026-07-01", lastChase: TODAY });
    expect(one(paid, A.recordReceipt(base(), "ss", 500, "2026-06-12", false, NOW + 20)).items[0]).toMatchObject({ received: 2000, receivedDate: "2026-06-12" });
  });
  it("'Mark as returned' is not undone by a note added later elsewhere", () => {
    const s = A.addNote(shop({ id: "s" }), TODAY, "start", NOW);
    const m = one(A.markReturned(s, TODAY, "T1", "2026-07-01", NOW + 10), A.addNote(s, TODAY, "x", NOW + 20));
    expect(m).toMatchObject({ returnedDate: TODAY, tracking: "T1" });
    expect(m.items[0]!.due).toBe("2026-07-01");
  });
  it("a line removed on one side stays removed; a line added on one side is kept", () => {
    const start = A.createClaim({ ...A.copyInput(base(), TODAY), items: [{ id: "l1", source: "mutuelle", expected: 100, due: "" }] }, NOW);
    const input = { ...A.copyInput(start, TODAY), items: [{ id: "l2", source: "other" as const, expected: 300, due: "" }] };
    const m = one(A.editClaim(start, input, NOW + 10), A.addNote(start, TODAY, "x", NOW + 20));
    expect(m.items.map((i) => i.id)).toEqual(["l2"]);
  });
  it("an expense archived on one side and reopened on the other leaves the archive", () => {
    const paid = A.recordReceipt(A.recordReceipt(base(), "ss", 2000, TODAY, false, NOW + 1), "mu", 900, TODAY, false, NOW + 2);
    const m = one(A.archiveClaim(paid, TODAY, NOW + 20), A.undoReceipt(paid, "mu", NOW + 10));
    expect(m.items[1]!.received).toBeNull();
    expect(m.archived).toBe(false);
  });
});

/** As stored by the version published before these times existed: no time on the parts nor on the lines. */
const old = (c: Claim): Claim => {
  const { at: _, ...rest } = c;
  return { ...rest, items: c.items.map(({ at: _at, mod: _mod, ...i }) => i) };
};
const form = (c: Claim, p: Partial<A.ClaimInput>): A.ClaimInput => ({ ...A.copyInput(c, c.date), ref: c.ref, notes: c.notes, returnBy: c.returnBy, returnedDate: c.returnedDate, tracking: c.tracking, claimBy: c.claimBy, sentDate: c.sentDate, items: c.items, ...p });
/** Both devices on this version; both on the previous one; the starting point stored by the previous one, then both updated. */
const VERSIONS: [string, (c: Claim) => Claim, (c: Claim) => Claim][] = [["new", (c) => c, (c) => c], ["old", (c) => c, old], ["old data, new app", old, (c) => c]];

describe.each(VERSIONS)("each part of an expense comes from the side that changed it (%s)", (_name, before, after) => {
  const start = (p: Partial<Claim> = {}) => before(A.addNote(claim({ id: "c", amount: 3000, needsRequest: true, items: [item({ id: "ss", expected: 2000 }), item({ id: "mu", source: "mutuelle", expected: 900 })], ...p }), TODAY, "start", NOW));
  const both = (a: Claim, b: Claim) => one(after(a), after(b));
  it("an amount corrected, then the claim sent elsewhere", () => {
    const s = start();
    const m = both(A.editClaim(s, form(s, { amount: 300 }), NOW + 10), A.markSent(s, TODAY, "", NOW + 20));
    expect(m).toMatchObject({ amount: 300, sentDate: TODAY, needsRequest: true, mod: NOW + 20 });
    expect(m.items).toHaveLength(2);
  });
  it("cancelled, then another part edited elsewhere: still cancelled", () => {
    const s = start();
    expect(both(A.cancelClaim(s, "twice", NOW + 10), A.editClaim(s, form(s, { label: "New label" }), NOW + 20))).toMatchObject({ cancelled: true, label: "New label" });
  });
  it("archived, then a note elsewhere: still archived", () => {
    const s = start({ needsRequest: false, items: [item({ id: "x", received: 1000 })] });
    expect(both(A.archiveClaim(s, TODAY, NOW + 10), A.addNote(s, TODAY, "x", NOW + 20)).archived).toBe(true);
  });
  it("a line removed, then a note elsewhere: it does not come back, and the other line stays", () => {
    const s = start();
    const m = both(A.editClaim(s, form(s, { items: [s.items[0]!] }), NOW + 10), A.addNote(s, TODAY, "x", NOW + 20));
    expect(m.items.map((i) => [i.id, i.expected])).toEqual([["ss", 2000]]);
  });
  it("a payment recorded, then a claim sent elsewhere", () => {
    const s = start();
    const m = both(A.recordReceipt(s, "ss", 1900, TODAY, false, NOW + 10), A.markSent(s, TODAY, "", NOW + 20));
    expect(m.sentDate).toBe(TODAY);
    expect(m.items.map((i) => i.received)).toEqual([1900, null]);
  });
  it("a payment corrected down after an undo wins over the earlier, larger one", () => {
    const paid = before(A.recordReceipt(start(), "ss", 1900, TODAY, false, NOW + 1));
    const fixed = A.recordReceipt(A.undoReceipt(paid, "ss", NOW + 10), "ss", 190, TODAY, false, NOW + 11);
    expect(both(fixed, A.addNote(paid, TODAY, "x", NOW + 20)).items[0]!.received).toBe(190);
    // Even when the other side touched the same line meanwhile.
    expect(both(fixed, A.writeOffGap(paid, "ss", NOW + 5)).items[0]!).toMatchObject({ received: 190, writeOff: false });
  });
  it("a payment undone stays undone against an older gap accepted elsewhere", () => {
    const paid = before(A.recordReceipt(start(), "ss", 700, TODAY, false, NOW + 1));
    expect(both(A.undoReceipt(paid, "ss", NOW + 20), A.writeOffGap(paid, "ss", NOW + 10)).items[0]!).toMatchObject({ received: null, writeOff: false });
  });
  it("two different payments on the same line add up; the same one entered twice does not", () => {
    const s = start();
    const a = A.recordReceipt(s, "ss", 500, "2026-06-10", false, NOW + 10);
    expect(both(a, A.recordReceipt(s, "ss", 700, "2026-06-12", false, NOW + 20)).items[0]!).toMatchObject({ received: 1200, receivedDate: "2026-06-12" });
    expect(both(a, A.recordReceipt(s, "ss", 500, "2026-06-10", false, NOW + 20)).items[0]!.received).toBe(500);
    // On top of an earlier payment both know.
    const p = before(A.recordReceipt(s, "ss", 100, "2026-06-05", false, NOW + 1));
    expect(both(A.recordReceipt(p, "ss", 500, "2026-06-10", false, NOW + 10), A.recordReceipt(p, "ss", 700, "2026-06-12", false, NOW + 20)).items[0]!.received).toBe(1300);
  });
});

describe.each([...VERSIONS, ["one updated", (c: Claim) => c, undefined] as const])("each line keeps its own actions (%s)", (_name, before, after) => {
  // Reimbursement of 30 €: 20 € and 9 € expected, 1 € out-of-pocket.
  const start = (items = [item({ id: "ss", expected: 2000 }), item({ id: "mu", source: "mutuelle", expected: 900 })]) =>
    before(A.addNote(claim({ id: "c", amount: 3000, needsRequest: true, items }), TODAY, "start", NOW));
  const cases = (a: Claim, b: Claim) => (after ? [one(after(a), after(b))] : [one(old(a), b), one(a, old(b))]);
  it("a payment on one line and a later one on the other line are both kept", () => {
    const s = start();
    for (const m of cases(A.recordReceipt(s, "ss", 2000, TODAY, false, NOW + 10), A.recordReceipt(s, "mu", 900, TODAY, false, NOW + 20))) {
      expect(m.items.map((i) => i.received)).toEqual([2000, 900]);
      expect(outOfPocket(m, TODAY)).toBe(100);
    }
  });
  it("two refusals on two lines are both kept", () => {
    const s = start();
    for (const m of cases(A.refuseItem(s, "ss", "no", NOW + 10), A.refuseItem(s, "mu", "late", NOW + 20))) {
      expect(m.items.map((i) => [i.refused, i.refusedReason])).toEqual([[true, "no"], [true, "late"]]);
      expect(claimStatus(m, TODAY)).toBe("refused");
      expect(outOfPocket(m, TODAY)).toBe(3000);
    }
  });
  it("a reminder on one line and one on the other are both kept", () => {
    const s = start();
    for (const m of cases(A.recordChase(s, "ss", "2026-06-10", "", "2026-07-01", NOW + 10), A.recordChase(s, "mu", "2026-06-12", "", "2026-07-05", NOW + 20)))
      expect(m.items.map((i) => [i.lastChase, i.due])).toEqual([["2026-06-10", "2026-07-01"], ["2026-06-12", "2026-07-05"]]);
  });
  it("a payment undone on one line does not undo the payment of the other", () => {
    const p = before(A.recordReceipt(start(), "ss", 2000, TODAY, false, NOW + 1));
    for (const m of cases(A.undoReceipt(p, "ss", NOW + 20), A.recordReceipt(p, "mu", 900, TODAY, false, NOW + 10))) expect(m.items.map((i) => i.received)).toEqual([null, 900]);
  });
  it("two lines of the same source, one paid on each side: both kept", () => {
    const s = start([item({ id: "m1", source: "mutuelle", expected: 2000 }), item({ id: "m2", source: "mutuelle", expected: 900 })]);
    for (const m of cases(A.recordReceipt(s, "m1", 2000, TODAY, false, NOW + 10), A.recordReceipt(s, "m2", 900, TODAY, false, NOW + 20))) expect(m.items.map((i) => i.received)).toEqual([2000, 900]);
  });
  it("the same payment entered on two days counts once, as do payments that would exceed what is expected", () => {
    const s = start();
    const a = A.recordReceipt(s, "ss", 2000, "2026-06-10", false, NOW + 10);
    for (const m of cases(a, A.recordReceipt(s, "ss", 2000, "2026-06-12", false, NOW + 20))) {
      expect(m.items[0]!).toMatchObject({ received: 2000, receivedDate: "2026-06-12" });
      expect(outOfPocket(m, TODAY)).toBe(100);
    }
    for (const m of cases(a, A.recordReceipt(s, "ss", 1950, "2026-06-12", false, NOW + 20))) expect(m.items[0]!.received).toBe(1950); // one of the two was mistyped
    for (const m of cases(A.recordReceipt(s, "ss", 500, "2026-06-10", false, NOW + 10), A.recordReceipt(s, "ss", 500, "2026-06-12", false, NOW + 20))) expect(m.items[0]!.received).toBe(500);
    // Exactly what is expected: nothing is missing any more.
    for (const m of cases(A.recordReceipt(s, "ss", 1200, "2026-06-10", false, NOW + 10), A.recordReceipt(s, "ss", 800, "2026-06-12", true, NOW + 20))) expect(m.items[0]!).toMatchObject({ received: 2000, writeOff: false });
  });
});

describe("what a newer version adds (attachments…)", () => {
  type Any = Claim & Record<string, unknown>;
  const plus = (c: Claim, files: string[], proofs?: number) => ({ ...c, attachments: files, items: c.items.map((i, k) => (k || proofs == null ? i : { ...i, proofs })) }) as Any;
  it("is not lost when only one copy has it, whichever is later, nor by an action done here", () => {
    const s = base();
    const withFiles = plus(s, ["a.pdf"], 2);
    const kept = (m: Claim) => { expect(m).toMatchObject({ attachments: ["a.pdf"] }); expect(m.items[0]).toMatchObject({ proofs: 2 }); };
    kept(one(withFiles, A.addNote(s, TODAY, "x", NOW + 9))); // the other copy is simply later
    kept(one(A.addNote(withFiles, TODAY, "x", NOW + 9), A.recordReceipt(s, "ss", 5, TODAY, false, NOW + 20))); // both changed
    kept(one(A.recordReceipt(withFiles, "ss", 5, TODAY, false, NOW + 20), A.addNote(s, TODAY, "x", NOW + 9)));
    kept(A.editClaim(withFiles, form(withFiles, { label: "New" }), NOW + 9));
    const m = one(withFiles, A.addNote(s, TODAY, "x", NOW + 9));
    expect(one(m, withFiles)).toEqual(m);
  });
  it("comes from the later copy when both have it", () => {
    const s = base();
    expect(one(A.addNote(plus(s, ["a.pdf"]), TODAY, "x", NOW + 9), A.addNote(plus(s, ["b.pdf"]), TODAY, "y", NOW + 20))).toMatchObject({ attachments: ["b.pdf"] });
  });
  it("keeps its times too, through an action, a merge and a file", () => {
    const s = A.recordReceipt(base(), "ss", 5, TODAY, false, NOW + 1);
    const t = { ...s, at: { ...s.at!, attachments: NOW + 1 }, items: s.items.map((i, k) => (k ? i : { ...i, at: { ...i.at, proofs: NOW + 1 } })) } as Claim;
    for (const c of [A.recordReceipt(t, "ss", 5, TODAY, false, NOW + 9), one(A.addNote(t, TODAY, "x", NOW + 9), A.recordReceipt(s, "ss", 5, TODAY, false, NOW + 20)), readDoc(JSON.parse(JSON.stringify(doc([t]))), TODAY).claims[0]!]) {
      expect(c.at).toMatchObject({ attachments: NOW + 1 });
      expect(c.items[0]!.at).toMatchObject({ proofs: NOW + 1 });
    }
  });
});

describe("parts of the same form", () => {
  it("two devices correcting different fields keep both; the same field keeps the latest", () => {
    const s = base();
    const m = one(A.editClaim(s, form(s, { amount: 300 }), NOW + 10), A.editClaim(s, form(s, { notes: "seen", items: s.items.map((i) => ({ ...i, due: "2026-08-01" })) }), NOW + 20));
    expect(m).toMatchObject({ amount: 300, notes: "seen" });
    expect(m.items.map((i) => i.due)).toEqual(["2026-08-01", "2026-08-01"]);
    expect(one(A.editClaim(s, form(s, { amount: 300 }), NOW + 10), A.editClaim(s, form(s, { amount: 400 }), NOW + 20)).amount).toBe(400);
  });
  it("returned on one side, notes edited on the other: still returned", () => {
    const s = A.addNote(shop({ id: "s" }), TODAY, "start", NOW);
    expect(one(A.markReturned(s, TODAY, "T1", "", NOW + 10), A.editClaim(s, form(s, { notes: "x" }), NOW + 20))).toMatchObject({ returnedDate: TODAY, tracking: "T1", notes: "x" });
  });
  it("a return turned into a kept purchase on one side has no return steps left from the other", () => {
    const s = A.addNote(shop({ id: "s" }), TODAY, "start", NOW);
    expect(one(A.editClaim(s, form(s, { category: "purchase", items: [] }), NOW + 10), A.markReturned(s, TODAY, "T1", "", NOW + 20))).toMatchObject({ category: "purchase", returnedDate: "", tracking: "" });
  });
  it("a payment on one side and a refusal on the other: the money is kept", () => {
    const m = one(A.recordReceipt(base(), "ss", 500, TODAY, false, NOW + 10), A.refuseItem(base(), "ss", "no", NOW + 20));
    expect(m.items[0]!).toMatchObject({ received: 500, refused: false });
  });
});

describe("what someone should look at after an import", () => {
  const check = (a: Claim, b: Claim) => importBackup(doc([a]), doc([b])).toCheck.map((c) => c.id);
  it("is named only when the same thing was changed on both sides, and only the first time", () => {
    const s = base();
    const a = A.editClaim(s, form(s, { amount: 300 }), NOW + 10);
    const b = A.editClaim(s, form(s, { amount: 400 }), NOW + 20);
    expect(check(a, b)).toEqual(["c"]);
    expect(check(mergeDocs(doc([a]), doc([b])).claims[0]!, b)).toEqual([]);
    expect(check(a, A.markSent(s, TODAY, "", NOW + 20))).toEqual([]);
    expect(check(a, A.editClaim(s, form(s, { amount: 300 }), NOW + 20))).toEqual([]); // the same correction twice
    expect(check(A.recordReceipt(s, "ss", 500, TODAY, false, NOW + 10), A.recordReceipt(s, "ss", 700, TODAY, false, NOW + 20))).toEqual(["c"]);
    // Equal payments: one is kept, but they may have been two.
    const twenty = (date: string, t: number) => A.recordReceipt(s, "ss", 1000, date, false, t);
    expect(check(twenty(TODAY, NOW + 10), twenty(TODAY, NOW + 20))).toEqual(["c"]);
    expect(check(twenty("2026-06-10", NOW + 10), twenty("2026-06-12", NOW + 20))).toEqual(["c"]);
    expect(check(old(twenty(TODAY, NOW + 10)), old(twenty(TODAY, NOW + 20)))).toEqual(["c"]);
    expect(check(twenty(TODAY, NOW + 10), A.recordReceipt(s, "mu", 900, TODAY, false, NOW + 20))).toEqual([]);
    // "To send myself" unticked on one side, the claim sent on the other.
    const care = A.addNote(claim({ id: "c", needsRequest: true }), TODAY, "start", NOW);
    expect(check(A.editClaim(care, form(care, { needsRequest: false }), NOW + 10), A.markSent(care, TODAY, "", NOW + 20))).toEqual(["c"]);
    expect(check(A.addNote(care, TODAY, "x", NOW + 10), A.markSent(care, TODAY, "", NOW + 20))).toEqual([]);
    // Removed on one side, changed on the other: kept, and said.
    const removed = A.editClaim(s, form(s, { items: [s.items[0]!] }), NOW + 10);
    const paid = A.recordReceipt(s, "mu", 900, TODAY, false, NOW + 20);
    expect(one(removed, paid).items.map((i) => i.received)).toEqual([null, 900]);
    expect(check(removed, paid)).toEqual(["c"]);
  });
});

describe("the journal of records without times", () => {
  it("every entry the app writes is recognised, in both languages", () => {
    for (const lang of ["en", "fr"] as const) {
      setLang(lang);
      const j = journal;
      const texts = [j.created(1), j.edited(), j.edited([{ source: "mutuelle", expected: 5 }]), j.received(1250, "retailer", TODAY, 5, true), j.receiptUndone("other"), j.chased("mutuelle", TODAY, "x", ""), j.refused("mutuelle", "no"),
        j.refusalUndone("mutuelle"), j.writtenOff(5, "mutuelle"), j.gapReopened("mutuelle"), j.sent(TODAY, ""), j.returned(TODAY, "", ""), j.cancelled("x"), j.restored(), j.archived(), j.unarchived(), j.note(TODAY, "Archived"), j.recurringCreated("x")];
      expect(texts.filter((t) => entryTouches(t).info === "all")).toEqual([]);
      expect(entryTouches(j.note(TODAY, "Received"))).toEqual({ info: [], lines: [] });
      for (const src of ["social_security", "mutuelle", "retailer", "grant", "other"] as const) {
        const about = [j.received(1250, src, TODAY, 5, true), j.receiptUndone(src), j.chased(src, TODAY, "from Mutuelle on", "2026-07-01"), j.refused(src, "asked by Other: no"), j.refusalUndone(src), j.writtenOff(5, src), j.gapReopened(src)];
        expect(about.map((t) => entryTouches(t).source), lang).toEqual(about.map(() => src));
      }
      expect([j.edited([{ source: "mutuelle", expected: 5 }]), j.returned(TODAY, "", ""), j.sent(TODAY, "by Other: x"), j.cancelled("by Other: x")].map((t) => entryTouches(t).source)).toEqual([undefined, undefined, undefined, undefined]);
      expect(readPayment(j.received(123456, "retailer", "2026-06-10", 5, true))).toEqual({ amount: 123456, source: "retailer", date: "10/06/2026" });
    }
    setLang("en");
    expect(entryTouches("something else")).toEqual({ info: "all", lines: "all" });
  });
});

describe("a later copy is taken as it is, so what was undone stays undone", () => {
  it("on every save: undoing a payment, removing a line", async () => {
    const paid = A.recordReceipt(base(), "ss", 2000, TODAY, false, NOW + 10);
    const undone = A.undoReceipt(paid, "ss", NOW + 20);
    expect(one(paid, undone)).toEqual(undone);
    const s = memoryStorage(doc([paid]));
    expect((await s.save(doc([undone]))).claims[0]!.items[0]!.received).toBeNull();
    const fewer = A.editClaim(base(), { ...A.copyInput(base(), TODAY), items: [{ id: "ss", source: "social_security", expected: 2000, due: "" }] }, NOW + 30);
    expect(one(base(), fewer).items.map((i) => i.id)).toEqual(["ss"]);
  });
  it("a merged expense wins over both copies it came from", () => {
    const a = A.recordReceipt(base(), "ss", 2000, TODAY, false, NOW + 10);
    const b = A.addNote(base(), TODAY, "x", NOW + 20);
    const m = one(a, b);
    expect(one(m, a)).toEqual(m);
    expect(one(m, b)).toEqual(m);
    // And undoing after the merge is respected.
    const undone = A.undoReceipt(m, "ss", NOW + 30);
    expect(one(undone, a)).toEqual(undone);
  });
  it("the times used to merge survive a backup file", () => {
    const a = A.recordReceipt(base(), "ss", 2000, TODAY, false, NOW + 10);
    expect(readDoc(JSON.parse(JSON.stringify(doc([a]))), TODAY).claims[0]).toEqual(a);
  });
});

describe("importing another device's file (D4)", () => {
  it("covers the backup reminder only when the file holds everything entered here", () => {
    const mine = claim({ id: "mine", mod: NOW });
    const theirs = claim({ id: "theirs", mod: NOW + 5 });
    expect(holdsAll(doc([theirs]), doc([mine]))).toBe(false);
    expect(holdsAll(doc([theirs, mine]), doc([structuredClone(mine)]))).toBe(true);
    expect(holdsAll(doc([mine]), doc([]))).toBe(true);
    expect(holdsAll(doc([A.addNote(mine, TODAY, "x", NOW + 9)]), doc([mine]))).toBe(true); // the file is later
    expect(holdsAll(doc([mine]), doc([A.addNote(mine, TODAY, "x", NOW + 9)]))).toBe(false);
    expect(holdsAll(doc([mine]), doc([], { gone: NOW }))).toBe(false);
  });
  it("counts a combined expense as updated, and nothing the second time", () => {
    const a = A.recordReceipt(base(), "ss", 2000, TODAY, false, NOW + 10);
    const b = A.addNote(base(), TODAY, "x", NOW + 20);
    const first = importBackup(doc([a]), doc([b]));
    expect(first).toMatchObject({ added: 0, updated: 1, removed: 0 });
    expect(importBackup(first.doc, doc([b]))).toMatchObject({ added: 0, updated: 0, removed: 0 });
  });
});

// ---------- random pairs ----------

/** Small deterministic generator (mulberry32). */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Applies `n` random actions, as a person would, at increasing times (sometimes the same as on the other device). */
function live(start: Claim, r: () => number, n: number): Claim {
  let c = start;
  for (let k = 0; k < n; k++) {
    const now = c.mod + 1 + Math.floor(r() * 5);
    const i = c.items[Math.floor(r() * c.items.length)];
    const steps: (() => Claim)[] = [
      () => A.addNote(c, TODAY, `note ${Math.floor(r() * 4)}`, now),
      () => A.recordReceipt(c, i!.id, 1 + Math.floor(r() * 900), TODAY, r() < 0.3, now),
      // The screen only offers to undo what was done.
      () => { if (i!.received == null) throw new Error(); return A.undoReceipt(c, i!.id, now); },
      () => A.recordChase(c, i!.id, TODAY, "", "2026-07-01", now),
      () => A.refuseItem(c, i!.id, "no", now),
      () => { if (!i!.refused) throw new Error(); return A.undoRefusal(c, i!.id, now); },
      () => A.cancelClaim(c, "why", now),
      () => A.restoreClaim(c, now),
      () => A.markSent(c, TODAY, "", now),
      () => A.archiveClaim(c, TODAY, now),
      () => A.editClaim(c, { ...A.copyInput(c, TODAY), label: `label ${Math.floor(r() * 3)}`, items: [...c.items.filter((x) => A.isLocked(x) || r() < 0.7), ...(r() < 0.4 ? [{ id: `n${Math.floor(r() * 1e6)}`, source: "other" as const, expected: 500, due: "" }] : [])] }, now),
    ];
    try { c = steps[Math.floor(r() * steps.length)]!(); } catch { /* not possible in this state */ }
  }
  return c;
}

/**
 * What a line must have received after a merge, worked out from the journals alone: the side that did something to its money
 * since the split; when both did, the sum of different payments that fit in what is expected, else the latest action.
 */
function expectedTotal(a: Claim, x: Item, b: Claim, y: Item, expected: number): number | null {
  const name = x.source === "mutuelle" ? "Mutuelle" : x.source === "retailer" ? "Retailer" : x.source === "other" ? "Other" : "Sécurité sociale";
  const own = (c: Claim, o: Claim) => c.log.filter((l) => !o.log.some((k) => k.t === l.t && k.text === l.text))
    .filter((l) => l.text.startsWith("Receipt cancelled (" + name) || (l.text.startsWith("Received ") && l.text.includes(` from ${name} on`)));
  const p = own(a, b), q = own(b, a);
  if (!p.length || !q.length) return p.length ? x.received : y.received;
  const paid = (l: Claim["log"]) => l.map((e) => (e.text.startsWith("Received") ? Math.round(Number(/€([\d.]+)/.exec(e.text)![1]) * 100) : NaN));
  const [u, v] = [paid(p), paid(q)];
  const sum = (n: number[]) => n.reduce((s, k) => s + k, 0);
  const shared = (x.received ?? 0) - sum(u);
  // Nothing undone (NaN), the same total before, no amount entered on both sides.
  if (shared >= 0 && shared === (y.received ?? 0) - sum(v) && !u.some((k) => v.includes(k)) && shared + sum(u) + sum(v) <= expected) return shared + sum(u) + sum(v);
  const last = (l: Claim["log"]) => Math.max(...l.map((e) => e.t));
  if (last(p) === last(q)) return Math.max(x.received ?? -1, y.received ?? -1) < 0 ? null : Math.max(x.received ?? 0, y.received ?? 0);
  return last(p) > last(q) ? x.received : y.received;
}

const sorted = (d: Doc) => ({
  ...d,
  claims: [...d.claims].sort((x, y) => (x.id < y.id ? -1 : 1)),
  budgets: [...(d.budgets ?? [])].sort((x, y) => (x.id < y.id ? -1 : 1)),
  recurring: [...(d.recurring ?? [])].sort((x, y) => (x.id < y.id ? -1 : 1)),
});

describe("merging any two copies", () => {
  it("does not depend on the order, changes nothing the second time, and never loses a journal entry", () => {
    const model: Recurring = { id: "r", label: "Sub", category: "other", subcategory: "", beneficiary: "", project: "", amount: 500, frequency: "monthly", start: "2026-04-10", end: "", from: "2026-04-10", paused: false, mod: 1 };
    let combined = 0, onlyNotes = 0, added = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const r = rng(seed);
      const starts = [claim({ id: "a", mod: NOW, amount: 5000, needsRequest: r() < 0.3, items: [item({ id: "1" }), item({ id: "2", source: "mutuelle" })] }), shop({ id: "b", mod: NOW, amount: 3000 })]
        .map((c) => live(c, r, Math.floor(r() * 4)));
      const side = (): Doc => {
        const stored = seed % 3 === 0 || (seed % 3 === 1 && r() < 0.5); // both, one or neither from the version without times
        const claims = starts.filter(() => r() < 0.9).map((c) => live(c, r, Math.floor(r() * 5))).map((c) => (stored ? old(c) : c));
        const deleted: Doc["deleted"] = r() < 0.2 ? { a: NOW + Math.floor(r() * 30) } : {};
        const budget: Budget = { id: r() < 0.5 ? "x" : "y", kind: "monthly", scope: "all", amount: 1 + Math.floor(r() * 3), mod: Math.floor(r() * 3) };
        const d = doc(claims, deleted, r() < 0.7 ? [budget] : [], r() < 0.7 ? [{ ...model, amount: 500 + Math.floor(r() * 2), mod: Math.floor(r() * 2) }] : []);
        const made = r() < 0.5 ? generateDue(d, TODAY, NOW + Math.floor(r() * 100)) : d;
        return { ...made, claims: made.claims.map((c) => (c.id.startsWith("rec:") && r() < 0.3 ? A.addNote(c, TODAY, "edited", NOW + 200 + Math.floor(r() * 5)) : c)) };
      };
      const a = side();
      const b = side();
      const before = JSON.stringify([a, b]);
      const ab = mergeDocs(a, b);
      expect(sorted(mergeDocs(b, a)), `seed ${seed}`).toEqual(sorted(ab));
      expect(mergeDocs(ab, b), `seed ${seed}`).toEqual(ab);
      expect(mergeDocs(ab, a), `seed ${seed}`).toEqual(ab);
      expect(sorted(mergeDocs(b, ab)), `seed ${seed}`).toEqual(sorted(ab));
      expect(JSON.stringify([a, b])).toBe(before); // the inputs are untouched
      for (const c of ab.claims) {
        const mine = a.claims.find((x) => x.id === c.id);
        const theirs = b.claims.find((x) => x.id === c.id);
        if (c !== mine && c !== theirs) combined++;
        if (c.id.startsWith("rec:")) continue; // two untouched automatic copies: one is enough
        if (mine && theirs && c !== mine && c !== theirs) {
          // Every part is the one of a side, whole; what both sides agree on is not touched.
          for (const [part, fields] of Object.entries(INFO_PARTS)) {
            const like = [mine, theirs].filter((x) => sameFields(x, c, fields)).length;
            if (part !== "archived") expect(like, `seed ${seed} ${part}`).toBeGreaterThan(0);
          }
          const known = new Set([...mine.items, ...theirs.items].map((i) => i.id));
          for (const i of c.items) {
            expect(known.has(i.id)).toBe(true);
            const [x, y] = [mine, theirs].map((s) => s.items.find((o) => o.id === i.id));
            if (!x || !y) { expect(i.received).toBe((x ?? y)!.received); continue; }
            const want = expectedTotal(mine, x, theirs, y, i.expected);
            expect(i.received, `seed ${seed} line ${i.id}`).toBe(want);
            if (want !== x.received && want !== y.received) added++;
          }
          // A line both sides still have is never dropped.
          for (const i of mine.items) if (theirs.items.some((o) => o.id === i.id)) expect(c.items.some((o) => o.id === i.id)).toBe(true);
          // Only notes on one side: everything else is the other side's.
          const notesOnly = (from: Claim, to: Claim) => from.log.filter((l) => !to.log.some((o) => o.t === l.t && o.text === l.text)).every((l) => /^\d\d\//.test(l.text));
          for (const [n, o] of [[mine, theirs], [theirs, mine]] as const) if (notesOnly(n, o) && !notesOnly(o, n)) {
            const plain = (x: Claim) => ({ ...old(x), log: [], mod: 0 });
            expect(plain(c), `seed ${seed}`).toEqual(plain(o));
            onlyNotes++;
          }
        }
        const has = new Set(c.log.map((l) => `${l.t} ${l.text}`));
        for (const l of [...(mine?.log ?? []), ...(theirs?.log ?? [])]) expect(has.has(`${l.t} ${l.text}`), `seed ${seed}`).toBe(true);
        expect(c.log.map((l) => l.t)).toEqual([...c.log.map((l) => l.t)].sort((x, y) => x - y));
      }
    }
    expect(combined).toBeGreaterThan(500); // the interesting case really happens
    expect(onlyNotes).toBeGreaterThan(50);
    expect(added).toBeGreaterThan(10);
  });

  it("three devices: each part changed by one of them only is kept, whoever meets whom first", () => {
    const s = base();
    const devices = [A.editClaim(s, form(s, { amount: 300 }), NOW + 10), A.cancelClaim(s, "twice", NOW + 20), A.recordReceipt(s, "mu", 900, TODAY, false, NOW + 30)];
    for (const [x, y, z] of [[0, 1, 2], [0, 2, 1], [1, 2, 0]] as const) {
      const m = one(one(devices[x]!, devices[y]!), devices[z]!);
      expect(m).toMatchObject({ amount: 300, cancelled: true });
      expect(m.items.map((i) => i.received)).toEqual([null, 900]);
      expect(m.log).toHaveLength(4);
    }
  });
  it("three devices that changed anything: they all agree once each has received the others' result", () => {
    for (let seed = 1; seed <= 500; seed++) {
      const r = rng(seed);
      const s = live(claim({ id: "a", mod: NOW, amount: 5000, items: [item({ id: "1" }), item({ id: "2", source: "mutuelle" })] }), r, 2);
      const start = r() < 0.5 ? old(s) : s;
      const [a, b, c] = [0, 1, 2].map(() => doc([live(start, r, 1 + Math.floor(r() * 3))])) as [Doc, Doc, Doc];
      const x = mergeDocs(mergeDocs(a, b), c);
      const y = mergeDocs(a, mergeDocs(b, c));
      const agreed = mergeDocs(x, y);
      expect(mergeDocs(y, x), `seed ${seed}`).toEqual(agreed);
      for (const d of [a, b, c, x, y]) expect(mergeDocs(d, agreed), `seed ${seed}`).toEqual(agreed);
    }
  });
});
