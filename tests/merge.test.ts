import { describe, expect, it } from "vitest";
import * as A from "../src/domain/actions";
import { holdsAll, importBackup, mergeDocs, readDoc } from "../src/domain/data";
import { generateDue } from "../src/domain/recurring";
import { claimStatus } from "../src/domain/status";
import type { Budget, Claim, Doc, Recurring } from "../src/domain/types";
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
  it("the same line: a chase on one side does not lose the payment of the other; two payments keep the larger total", () => {
    const paid = A.recordReceipt(base(), "ss", 1500, "2026-06-10", false, NOW + 10);
    expect(one(paid, A.recordChase(base(), "ss", TODAY, "", "2026-07-01", NOW + 20)).items[0]).toMatchObject({ received: 1500, receivedDate: "2026-06-10", due: "2026-07-01", lastChase: TODAY });
    expect(one(paid, A.recordReceipt(base(), "ss", 500, "2026-06-12", false, NOW + 20)).items[0]).toMatchObject({ received: 1500, receivedDate: "2026-06-12" });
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
      () => A.undoReceipt(c, i!.id, now),
      () => A.recordChase(c, i!.id, TODAY, "", "2026-07-01", now),
      () => A.refuseItem(c, i!.id, "no", now),
      () => A.undoRefusal(c, i!.id, now),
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

const sorted = (d: Doc) => ({
  ...d,
  claims: [...d.claims].sort((x, y) => (x.id < y.id ? -1 : 1)),
  budgets: [...(d.budgets ?? [])].sort((x, y) => (x.id < y.id ? -1 : 1)),
  recurring: [...(d.recurring ?? [])].sort((x, y) => (x.id < y.id ? -1 : 1)),
});

describe("merging any two copies", () => {
  it("does not depend on the order, changes nothing the second time, and never loses a journal entry", () => {
    const model: Recurring = { id: "r", label: "Sub", category: "other", subcategory: "", beneficiary: "", project: "", amount: 500, frequency: "monthly", start: "2026-04-10", end: "", from: "2026-04-10", paused: false, mod: 1 };
    let combined = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const r = rng(seed);
      const starts = [claim({ id: "a", mod: NOW, amount: 5000, needsRequest: r() < 0.3, items: [item({ id: "1" }), item({ id: "2", source: "mutuelle" })] }), shop({ id: "b", mod: NOW, amount: 3000 })]
        .map((c) => live(c, r, Math.floor(r() * 4)));
      const side = (): Doc => {
        const claims = starts.filter(() => r() < 0.9).map((c) => live(c, r, Math.floor(r() * 5)));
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
        const has = new Set(c.log.map((l) => `${l.t} ${l.text}`));
        for (const l of [...(mine?.log ?? []), ...(theirs?.log ?? [])]) expect(has.has(`${l.t} ${l.text}`), `seed ${seed}`).toBe(true);
        expect(c.log.map((l) => l.t)).toEqual([...c.log.map((l) => l.t)].sort((x, y) => x - y));
      }
    }
    expect(combined).toBeGreaterThan(500); // the interesting case really happens
  });
});
