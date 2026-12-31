import { afterEach, describe, expect, it } from "vitest";
import * as A from "../src/domain/actions";
import { importBackup, mergeDocs } from "../src/domain/data";
import { setLang } from "../src/domain/locale";
import type { Claim, Doc, Item } from "../src/domain/types";
import { claim, item, NOW, TODAY } from "./fixtures";

afterEach(() => setLang("en"));
const doc = (...claims: Claim[]): Doc => ({ version: 3, claims, budgets: [], recurring: [], deleted: {} });
/** As stored by the version published before the times by part existed. */
const old = (c: Claim): Claim => {
  const { at: _, ...rest } = c;
  return { ...rest, items: c.items.map(({ at: _at, mod: _mod, ...i }) => i) };
};
const same = (c: Claim) => c;
const E = "2026-06-10";

describe.each([["new", same, same], ["old", old, old], ["one updated", same, old]] as const)("payments of one line on several devices (%s)", (_name, pc, phone) => {
  const start = (expected = 10000) => pc(A.addNote(claim({ id: "c", amount: 20000, items: [item({ id: "ss", expected }), item({ id: "mu", source: "mutuelle", expected: 900 })] }), TODAY, "start", NOW));
  const pay = (c: Claim, euros: number, t: number) => A.recordReceipt(c, "ss", euros * 100, E, false, NOW + t);
  const undo = (c: Claim, t: number) => A.undoReceipt(c, "ss", NOW + t);
  const got = (c: Claim) => c.items[0]!.received;
  /** `a` imports the file of `b`: the result, whichever imports, and whether the expense is named to be checked. */
  const imports = (a: Claim, b: Claim) => {
    const r = importBackup(doc(a), doc(b));
    expect(mergeDocs(doc(b), doc(a)).claims[0]).toEqual(r.doc.claims[0]);
    return { c: r.doc.claims[0]!, check: r.toCheck.length > 0 };
  };

  it("one payment entered on two devices, another on a third: both count, in any order", () => {
    const s = start();
    const [a, b, c] = [pc(pay(s, 7, 10)), phone(pay(s, 7, 20)), phone(pay(s, 5, 30))];
    const ab = imports(a, b);
    expect([got(ab.c), ab.check]).toEqual([700, true]);
    const abc = imports(pc(ab.c), c);
    expect([got(abc.c), abc.check]).toEqual([1200, true]);
    const bc = imports(b, c).c;
    expect(got(bc)).toBe(1200);
    expect(got(imports(phone(bc), pc(ab.c)).c)).toBe(1200);
    expect(got(imports(pc(abc.c), phone(bc)).c)).toBe(1200);
  });
  it("a second equal payment on one side is not mistaken for the one entered twice", () => {
    const s = pc(pay(start(), 10, 1));
    const a = pc(pay(pay(s, 10, 10), 25, 11));
    const b = phone(pay(s, 25, 20));
    const first = pc(imports(a, b).c);
    expect(got(first)).toBe(4500);
    const b2 = phone(pay(b, 3, 30));
    expect(got(b2)).toBe(3800);
    expect(got(imports(first, b2).c)).toBe(4800);
    expect(got(imports(b2, a).c)).toBe(4800); // directly, the same
  });
  it("a cancelled receipt only takes away what its author knew", () => {
    const s = start();
    const mistake = pay(s, 70, 10);
    const b = phone(pay(s, 5, 20));
    for (const t of [11, 30]) { // cancelled before or after the other device's entry
      const m = imports(pc(undo(mistake, t)), b);
      expect([got(m.c), m.c.items[0]!.receivedDate, m.check]).toEqual([500, E, true]);
      const again = imports(pc(pay(undo(mistake, t), 7, t + 1)), b);
      expect(got(again.c)).toBe(1200);
      // What the other enters next is still added, and its own cancellation leaves the 7.
      expect(got(imports(pc(again.c), phone(pay(b, 2, 40))).c)).toBe(1400);
      expect(got(imports(pc(again.c), phone(undo(b, 40))).c)).toBe(700);
      expect(got(imports(pc(m.c), phone(undo(b, 40))).c)).toBeNull();
    }
  });
  it("a payment both know, cancelled on one side: gone; corrected there: the correction, plus what the other added", () => {
    const p = pc(pay(start(), 20, 1));
    const b = phone(pay(p, 5, 20));
    expect(got(imports(pc(undo(p, 10)), b).c)).toBe(500);
    expect(got(imports(pc(pay(undo(p, 10), 2, 11)), b).c)).toBe(700);
    // Cancelled and corrected in the same way on both.
    expect(got(imports(pc(pay(undo(p, 10), 19, 11)), phone(pay(undo(p, 20), 19, 21))).c)).toBe(1900);
  });
  it("a payment entered on both, then cancelled on one after having met: the entry of the other stands", () => {
    const s = start();
    const [a, b] = [pc(pay(s, 7, 10)), phone(pay(s, 7, 20))];
    const ab = pc(imports(a, b).c);
    expect(got(imports(ab, phone(undo(b, 30))).c)).toBe(700); // as when they had not met
    expect(got(imports(a, phone(undo(b, 30))).c)).toBe(700);
  });
  it("a gap accepted for one total is not accepted for a smaller one", () => {
    const p = pc(pay(start(2000), 19, 1));
    const m = imports(pc(pay(undo(p, 10), 1, 11)), phone(A.writeOffGap(p, "ss", NOW + 20)));
    expect(m.c.items[0]!).toMatchObject({ received: 100, writeOff: false });
    expect(m.check).toBe(true);
  });
  it("above what is expected, the larger side stays; raised later, what comes next is added", () => {
    const s = start(2000);
    const [a, b] = [pc(pay(s, 20, 10)), phone(pay(s, 19, 20))];
    const m = pc(imports(a, b).c);
    expect(got(m)).toBe(2000);
    const b2 = phone(pay(A.editClaim(b, { ...A.copyInput(b, b.date), items: b.items.map((i) => ({ ...i, expected: 5000 })) }, NOW + 30), 5, 31));
    expect(got(imports(m, b2).c)).toBe(2500);
  });
});

describe("a line without times of its own", () => {
  it("kept by a merge although removed elsewhere, it keeps its payment at the next one", () => {
    const start = old(A.addNote(claim({ id: "c", items: [item({ id: "ss" }), item({ id: "mu", source: "mutuelle" })] }), TODAY, "start", NOW));
    const removed = old(A.editClaim(start, { ...A.copyInput(start, start.date), items: [start.items[0]!] }, NOW + 10));
    const paid = old(A.recordReceipt(start, "mu", 900, TODAY, false, NOW + 20));
    const first = importBackup(doc(removed), doc(paid));
    const m = first.doc.claims[0]!;
    expect(m.items[1]).toMatchObject({ received: 900, mod: NOW + 20, at: { money: NOW + 20 } });
    expect(first.toCheck).toHaveLength(1);
    // Both go on separately; the one that removed the line has still not seen the payment.
    const next = mergeDocs(doc(A.addNote(m, TODAY, "x", NOW + 30)), doc(old(A.addNote(removed, TODAY, "y", NOW + 40)))).claims[0]!;
    expect(next.items.map((i) => i.received)).toEqual([null, 900]);
  });
});

// ---------- three devices, many exchanges ----------

/** Small deterministic generator (mulberry32). */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const key = (l: Claim["log"][number]) => `${l.t} ${l.text}`;

interface Run { exact: number; undone: number; shared: number; /** Seeds where a cancelled payment was taken for an equal one that was not. */ mistaken: Set<number> }
/**
 * Three devices, each in its language, some still on the version without times, with clocks a little apart. They pay, cancel,
 * accept gaps, chase and note, and import one another's file, one way or both, at any moment. What each must show is worked
 * out aside: a payment counts on a device that knows it, unless a cancellation it also knows was made in sight of it.
 */
function simulate(seed: number, amountOf: (r: () => number, used: Set<number>) => number, out: Run) {
  const r = rng(seed);
  const forms = [0, 1, 2].map(() => (r() < 0.4 ? old : same));
  const langs = [0, 1, 2].map(() => (r() < 0.5 ? "en" : "fr") as "en" | "fr");
  const skew = [0, 1, 2].map(() => Math.floor(r() * 40));
  const first = A.addNote(claim({ id: "c", mod: NOW, amount: 900000, items: [item({ id: "ss", expected: 0 }), item({ id: "mu", source: "mutuelle", expected: 0 })] }), TODAY, "start", NOW);
  const devices = forms.map((f) => f(first));
  const cents = new Map<string, { line: string; amount: number }>();
  const cancels = new Map<string, { line: string; seen: Set<string> }>();
  /** Filled only when every amount must be different. */
  const used = new Set<number>();
  const line = (c: Claim, id: string): Item => c.items.find((i) => i.id === id)!;
  /** The payments of a line that count on this device. */
  const alive = (c: Claim, id: string) => {
    const keys = c.log.map(key);
    const gone = new Set(keys.flatMap((k) => (cancels.get(k)?.line === id ? [...cancels.get(k)!.seen] : [])));
    return keys.flatMap((k) => { const p = cents.get(k); return p?.line === id && !gone.has(k) ? [p.amount] : []; });
  };
  const total = (n: number[]) => n.reduce((s, x) => s + x, 0);
  const check = (c: Claim, what: string) => {
    for (const id of ["ss", "mu"]) {
      const counted = alive(c, id), shown = line(c, id).received ?? 0;
      const distinct = new Set(counted).size === counted.length;
      if (used.size === 0 && shown > total(counted)) { out.mistaken.add(seed); continue; } // equal amounts only: said in the known limits, never less
      // Different amounts: exactly their sum. Equal ones may be the same payment entered twice: each amount at least once.
      if (distinct) { expect(shown, what).toBe(total(counted)); if (counted.length > 1) out.exact++; }
      else { expect(shown, what).toBeGreaterThanOrEqual(total([...new Set(counted)])); expect(shown, what).toBeLessThanOrEqual(total(counted)); out.shared++; }
    }
  };
  const importInto = (to: number, from: number, what: string) => {
    const before = devices[to]!;
    const { doc: merged } = importBackup(doc(before), doc(devices[from]!));
    const after = merged.claims[0]!;
    const known = new Set(before.log.map(key));
    for (const id of ["ss", "mu"]) {
      const learned = after.log.some((l) => !known.has(key(l)) && cancels.get(key(l))?.line === id);
      const tooMuch = used.size === 0 && (line(before, id).received ?? 0) > total(alive(before, id));
      if (!learned && !tooMuch) expect(line(after, id).received ?? 0, `${what}: goes down without a cancellation`).toBeGreaterThanOrEqual(line(before, id).received ?? 0);
      if (learned) out.undone++;
    }
    devices[to] = forms[to]!(after);
    check(devices[to]!, what);
    expect(mergeDocs(merged, doc(devices[from]!)), `${what} again`).toEqual(merged);
  };
  for (let k = 0; k < 14; k++) {
    const d = Math.floor(r() * 3);
    const c = devices[d]!;
    const what = `seed ${seed} step ${k} device ${d}`;
    const now = Math.max(NOW + 100 * (k + 1) + skew[d]!, c.mod + 1);
    const id = r() < 0.8 ? "ss" : "mu";
    const p = r();
    setLang(langs[d]!);
    if (p < 0.38) {
      const amount = amountOf(r, used);
      const next = A.recordReceipt(c, id, amount, TODAY, false, now);
      cents.set(key(next.log.at(-1)!), { line: id, amount });
      devices[d] = forms[d]!(next);
    } else if (p < 0.5) {
      if (line(c, id).received == null) continue; // the screen only offers to cancel what was received
      const next = A.undoReceipt(c, id, now);
      cancels.set(key(next.log.at(-1)!), { line: id, seen: new Set(c.log.map(key)) });
      devices[d] = forms[d]!(next);
    } else if (p < 0.55) devices[d] = forms[d]!(A.addNote(c, TODAY, `n${k}`, now));
    else if (p < 0.6) devices[d] = forms[d]!(A.recordChase(c, id, TODAY, "", "2026-07-01", now));
    else {
      const from = (d + 1 + Math.floor(r() * 2)) % 3;
      importInto(d, from, what);
      if (r() < 0.4) importInto(from, d, `${what} and back`);
    }
    check(devices[d]!, what);
  }
  // Each gets the result of the others, twice around: all the same.
  for (let round = 0; round < 2; round++) for (const [to, from] of [[0, 1], [0, 2], [1, 0], [2, 0]] as const) importInto(to, from, `seed ${seed} end`);
  const shown = devices.map((c) => c.items.map((i) => [i.id, i.received, i.receivedDate, i.writeOff]));
  expect(shown[1], `seed ${seed}`).toEqual(shown[0]);
  expect(shown[2], `seed ${seed}`).toEqual(shown[0]);
}

describe("three devices that pay, cancel and import one another's file, many times", () => {
  it("different amounts: every device shows exactly the payments it knows that were not cancelled in sight", () => {
    const out: Run = { exact: 0, undone: 0, shared: 0, mistaken: new Set() };
    for (let seed = 1; seed <= 1500; seed++) simulate(seed, (r, used) => { let x = 0; do x = 100 + Math.floor(r() * 200000); while (used.has(x)); used.add(x); return x; }, out);
    expect(out.shared).toBe(0);
    expect(out.exact).toBeGreaterThan(5000);
    expect(out.undone).toBeGreaterThan(500);
  });
  it("amounts that often repeat: none is lost, the total never goes down without a cancellation, and all agree at the end", () => {
    const out: Run = { exact: 0, undone: 0, shared: 0, mistaken: new Set() };
    for (let seed = 1; seed <= 1500; seed++) simulate(seed, (r) => [500, 700, 1200, 2500][Math.floor(r() * 4)]!, out);
    expect(out.mistaken.size).toBeLessThanOrEqual(5); // of 1500
    expect(out.shared).toBeGreaterThan(2000);
    expect(out.exact).toBeGreaterThan(2000);
  });
});
