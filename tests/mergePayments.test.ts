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
  it.each([[[12, 12, 5]], [[12, 5, 12]], [[5, 12, 12]]])("two equal payments here and another entered on both (%j): cancelled there, all of them stand", (euros) => {
    const s = start();
    const a = pc(euros.reduce((c, e, k) => pay(c, e, 10 + k), s));
    const b = phone(pay(s, 5, 20));
    const ab = pc(imports(a, b).c);
    expect(got(ab)).toBe(2900);
    const m = imports(ab, phone(undo(b, 30))); // it never saw the payments of the other device
    expect([got(m.c), m.check]).toEqual([2900, true]);
  });
  it("a mistake that left no room for a payment, cancelled where it was made: the payment is back", () => {
    const s = start();
    const a = pc(pay(undo(pay(s, 15, 10), 11), 8, 12));
    const b = phone(pay(s, 95, 20));
    const ab = imports(a, b);
    expect([got(ab.c), ab.check]).toEqual([9500, true]); // 103 would be above the 100 expected
    const b2 = phone(undo(b, 30));
    const m = imports(pc(ab.c), b2);
    expect([got(m.c), m.check]).toEqual([800, true]);
    expect(got(imports(pc(ab.c), phone(pay(b2, 9, 40))).c)).toBe(1700);
    expect(got(imports(pc(m.c), phone(pay(b2, 9, 40))).c)).toBe(1700);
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

describe("time taken", () => {
  /** `lines` expenses that each side changed: `each` payments of its own, all different; `more` is what happens after. */
  const copies = (lines: number, each: number, expected: number, more: (c: Claim) => Claim, amount = (side: number, k: number) => 100 + 7 * k + 101 * side) => [0, 1].map((side) => {
    let c = A.addNote(claim({ id: "c", amount: 900000, items: [item({ id: "ss", expected })] }), TODAY, "start", NOW);
    for (let k = 0; k < each; k++) c = A.recordReceipt(c, "ss", amount(side, k), TODAY, false, NOW + 10 + 2 * k + side);
    if (side) c = more(c);
    return doc(...Array.from({ length: lines }, (_, n) => ({ ...c, id: `c${n}` })));
  }) as [Doc, Doc];
  const time = (a: Doc, b: Doc) => { const t = performance.now(); mergeDocs(a, b); return performance.now() - t; };
  const nothing = (c: Claim) => c;
  // Far above what they take (tens to hundreds of milliseconds), far below what trying every pair of readings took (44 s and 5 s).
  it.each([
    ["100 lines, 12 payments on each side", 100, 12, 0, nothing],
    ["100 lines whose totals nothing explains", 100, 12, 0, (c: Claim) => ({ ...c, items: c.items.map((i) => ({ ...i, received: i.received! + 1 })) })],
    ["100 lines, 12 payments and a cancellation", 100, 12, 0, (c: Claim) => A.recordReceipt(A.undoReceipt(c, "ss", NOW + 90), "ss", 5, TODAY, false, NOW + 91)],
    ["5000 expenses, 8 payments and a cancellation", 5000, 8, 0, (c: Claim) => A.undoReceipt(c, "ss", NOW + 90)],
    ["5000 expenses, 8 payments, above the ceiling", 5000, 8, 1500, nothing],
  ] as const)("%s", (_name, lines, each, expected, more) => {
    const [a, b] = copies(lines, each, expected, more);
    const t = time(a, b);
    expect(t).toBeLessThan(4000);
  });
  it("12 equal payments on each side", () => {
    const [a, b] = copies(100, 12, 0, (c) => ({ ...c, items: c.items.map((i) => ({ ...i, received: 700 })) }), () => 100);
    const t = time(a, b);
    expect(t).toBeLessThan(4000);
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

interface Setup { devices: number; /** Of the line "ss"; 0: not known, no ceiling. */ expected: number; cancels: boolean; amountOf: (r: () => number, used: Set<number>) => number }
/** Seeds where some device showed too little or too much, and how often each kind of thing happened. */
interface Run { exact: number; undone: number; shared: number; above: number; low: Set<number>; high: Set<number>; /** A wrong total made from two right ones without a word. */ silent: string[] }
interface Payment { line: string; amount: number; /** What its author knew. */ seen: Set<string> }
/**
 * Devices, each in its language, some still on the version without times, with clocks a little apart. They pay, cancel,
 * accept gaps, chase and note, and import one another's file, one way or both, at any moment. What each must show is worked
 * out aside: a payment counts on a device that knows it, unless a cancellation it also knows was made in sight of it. Equal
 * payments, none made in sight of another, may be the same one entered on several devices: one of them at least must count.
 * Two that one device made, or one made in sight of the other, are two payments.
 */
function simulate(seed: number, { devices: count, expected, cancels: cancelling, amountOf }: Setup, out: Run) {
  const r = rng(seed);
  const all = Array.from({ length: count }, (_, k) => k);
  const forms = all.map(() => (r() < 0.4 ? old : same));
  const langs = all.map(() => (r() < 0.5 ? "en" : "fr") as "en" | "fr");
  const skew = all.map(() => Math.floor(r() * 40));
  const first = A.addNote(claim({ id: "c", mod: NOW, amount: 900000, items: [item({ id: "ss", expected }), item({ id: "mu", source: "mutuelle", expected: 0 })] }), TODAY, "start", NOW);
  const devices = forms.map((f) => f(first));
  const payments = new Map<string, Payment>();
  const cancels = new Map<string, { line: string; seen: Set<string> }>();
  const used = new Set<number>();
  const line = (c: Claim, id: string): Item => c.items.find((i) => i.id === id)!;
  const total = (n: number[]) => n.reduce((s, x) => s + x, 0);
  /** What must count on this device: between the least and the most; then the largest payment, and how many there are. */
  const ranges = new WeakMap<Claim, Record<string, [number, number, number, number]>>();
  const range = (c: Claim, id: string) => {
    const done = ranges.get(c) ?? {};
    ranges.set(c, done);
    return (done[id] ??= worked(c, id));
  };
  const worked = (c: Claim, id: string): [number, number, number, number] => {
    const keys = c.log.map(key);
    const gone = new Set(keys.flatMap((k) => (cancels.get(k)?.line === id ? [...cancels.get(k)!.seen] : [])));
    const alive = keys.filter((k) => payments.get(k)?.line === id && !gone.has(k));
    const equal = Map.groupBy(alive, (k) => payments.get(k)!.amount);
    /** The longest run of equal payments each made in sight of the one before: certainly as many payments. */
    const run = (k: string, of: string[]): number => 1 + Math.max(0, ...of.filter((j) => payments.get(k)!.seen.has(j)).map((j) => run(j, of)));
    return [total([...equal].map(([amount, of]) => amount * Math.max(...of.map((k) => run(k, of))))), total(alive.map((k) => payments.get(k)!.amount)), Math.max(0, ...equal.keys()), alive.length];
  };
  const above = (c: Claim, id: string) => line(c, id).expected > 0 && range(c, id)[1] > line(c, id).expected;
  /** 0 when what is shown is right, else too low (-1) or too high (1). */
  const wrong = (c: Claim, id: string): number => {
    const shown = line(c, id).received ?? 0;
    const [least, most, largest, n] = range(c, id);
    // Above the ceiling, the larger of two sides stays: which ones they were depends on who met whom.
    if (above(c, id)) { out.above++; return shown < largest ? -1 : shown > most ? 1 : 0; }
    if (least === most) { if (n > 1) out.exact++; } else out.shared++;
    return shown < least ? -1 : shown > most ? 1 : 0;
  };
  const check = (c: Claim) => {
    for (const id of ["ss", "mu"]) { const w = wrong(c, id); if (w) (w < 0 ? out.low : out.high).add(seed); }
  };
  const importInto = (to: number, from: number, what: string) => {
    const before = devices[to]!, other = devices[from]!;
    const { doc: merged, toCheck } = importBackup(doc(before), doc(other));
    const after = merged.claims[0]!;
    const known = new Set(before.log.map(key));
    for (const id of ["ss", "mu"]) {
      const learned = after.log.some((l) => !known.has(key(l)) && cancels.get(key(l))?.line === id);
      const right = !wrong(before, id) && !wrong(other, id);
      if (!learned && right && !above(after, id)) expect(line(after, id).received ?? 0, `${what}: goes down without a cancellation`).toBeGreaterThanOrEqual(line(before, id).received ?? 0);
      if (learned) out.undone++;
      if (right && wrong(after, id) && !toCheck.length) out.silent.push(what);
    }
    devices[to] = forms[to]!(after);
    check(devices[to]!);
    expect(mergeDocs(merged, doc(other)), `${what} again`).toEqual(merged);
  };
  for (let k = 0; k < 14; k++) {
    const d = Math.floor(r() * count);
    const c = devices[d]!;
    const what = `seed ${seed} step ${k} device ${d}`;
    const now = Math.max(NOW + 100 * (k + 1) + skew[d]!, c.mod + 1);
    const id = r() < 0.8 ? "ss" : "mu";
    const p = r();
    setLang(langs[d]!);
    if (p < 0.38) {
      const amount = amountOf(r, used);
      const next = A.recordReceipt(c, id, amount, TODAY, false, now);
      payments.set(key(next.log.at(-1)!), { line: id, amount, seen: new Set(c.log.map(key)) });
      devices[d] = forms[d]!(next);
    } else if (p < 0.5) {
      if (!cancelling || line(c, id).received == null) continue; // the screen only offers to cancel what was received
      const next = A.undoReceipt(c, id, now);
      cancels.set(key(next.log.at(-1)!), { line: id, seen: new Set(c.log.map(key)) });
      devices[d] = forms[d]!(next);
    } else if (p < 0.55) devices[d] = forms[d]!(A.addNote(c, TODAY, `n${k}`, now));
    else if (p < 0.6) devices[d] = forms[d]!(A.recordChase(c, id, TODAY, "", "2026-07-01", now));
    else {
      const from = (d + 1 + Math.floor(r() * (count - 1))) % count;
      importInto(d, from, what);
      if (r() < 0.4) importInto(from, d, `${what} and back`);
    }
    check(devices[d]!);
  }
  // Each gets the result of the others, twice around: all the same.
  for (let round = 0; round < 2; round++) {
    for (const k of all.slice(1)) importInto(0, k, `seed ${seed} end`);
    for (const k of all.slice(1)) importInto(k, 0, `seed ${seed} end`);
  }
  const shown = devices.map((c) => c.items.map((i) => [i.id, i.received, i.receivedDate, i.writeOff]));
  for (const s of shown) expect(s, `seed ${seed}`).toEqual(shown[0]);
}

const LIMIT = 60_000;
const different: Setup["amountOf"] = (r, used) => { let x = 0; do x = 100 + Math.floor(r() * 9000); while (used.has(x)); used.add(x); return x; };
const repeated: Setup["amountOf"] = (r) => [500, 700, 1200, 2500][Math.floor(r() * 4)]!;
function runs(setup: Setup): Run {
  const seeds = setup.devices === 3 ? 1000 : 500;
  const out: Run = { exact: 0, undone: 0, shared: 0, above: 0, low: new Set(), high: new Set(), silent: [] };
  for (let seed = 1; seed <= seeds; seed++) simulate(seed, setup, out);
  return out;
}

describe.each([2, 3, 4])("%d devices that pay, cancel and import one another's file, many times", (devices) => {
  it("different amounts, no ceiling: every device shows exactly the payments it knows that were not cancelled in sight", () => {
    const out = runs({ devices, expected: 0, cancels: true, amountOf: different });
    expect([out.low.size, out.high.size, out.shared]).toEqual([0, 0, 0]);
    expect(out.exact).toBeGreaterThan(5000);
    expect(out.undone).toBeGreaterThan(300);
  }, LIMIT);
  it.each([0, 5000])("nothing cancelled, amounts that often repeat, %d expected: none lost, none counted twice", (expected) => {
    const out = runs({ devices, expected, cancels: false, amountOf: repeated });
    expect([out.low.size, out.high.size]).toEqual([0, 0]);
    expect(out.shared).toBeGreaterThan(1000);
    if (expected) expect(out.above).toBeGreaterThan(1000);
  }, LIMIT);
  // The known limits (header of mergeClaims.ts): these totals can be wrong, in fewer than one run in 100, and the import that
  // makes a wrong total out of two right ones always says "to be checked". A device that takes it from there hears nothing.
  const rarely = (out: Run) => {
    expect(out.silent).toEqual([]);
    expect(out.low.size).toBeLessThan(devices === 3 ? 10 : 5);
    expect(out.high.size).toBeLessThan(devices === 3 ? 10 : 5);
  };
  it("different amounts, a ceiling and cancellations: rarely wrong, never without a word where it happens", () => {
    const out = runs({ devices, expected: 10000, cancels: true, amountOf: different });
    rarely(out);
    expect(out.high.size).toBe(0);
    expect(out.above).toBeGreaterThan(5000);
  }, LIMIT);
  it.each([0, 5000])("amounts that often repeat and cancellations, %d expected: the same", (expected) => {
    const out = runs({ devices, expected, cancels: true, amountOf: repeated });
    rarely(out);
    expect(out.undone).toBeGreaterThan(300);
  }, LIMIT);
});
