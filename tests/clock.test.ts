import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as A from "../src/domain/actions";
import { clockProblem, setBuildTime, settleClaimTimes, settleTime } from "../src/domain/clock";
import { capDeletions, importBackup, mergeDocs, oddDates, readDoc } from "../src/domain/data";
import { cleanDate } from "../src/domain/dates";
import type { Claim, Doc } from "../src/domain/types";
import { claim, item, NOW, TODAY } from "./fixtures";

const DAY = 86_400_000;
const at = (iso: string) => Date.parse(iso);
/** The same moment on a clock ten years ahead. */
const WRONG = at("2036-06-15T10:00:00Z");
const doc = (claims: Claim[], p: Partial<Doc> = {}): Doc => ({ version: 3, claims, budgets: [], recurring: [], deleted: {}, ...p });
/** What the app reads back from a file. */
const read = (d: Doc) => readDoc(JSON.parse(JSON.stringify(d)), TODAY);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); setBuildTime(0); });

describe("a clock that is clearly wrong", () => {
  it("is known by its year, and by the day the app was built", () => {
    expect(clockProblem(0)).toBe("past");
    expect(clockProblem(at("2101-01-02"))).toBe("future");
    expect(clockProblem(NaN)).toBe("past");
    expect(clockProblem(NOW)).toBeNull();
    setBuildTime(at("2026-06-01"));
    expect(clockProblem(at("2025-06-15"))).toBe("past");
    expect(clockProblem(at("2026-05-31"))).toBeNull(); // another time zone
    expect(clockProblem(WRONG)).toBe("future");
    expect(clockProblem(at("2029-01-01"))).toBeNull(); // an app not opened for a while
    // An app never updated, but used all along, keeps working.
    expect(clockProblem(WRONG, at("2036-05-01"))).toBeNull();
  });
});

describe("times that cannot be true are brought back when they are read", () => {
  const visit = () => claim({ id: "a", mod: NOW - 9 * DAY, log: [{ t: NOW - 9 * DAY, text: "Expense created" }], items: [item({ id: "ss", expected: 2000 })] });
  it("after the last one that can, in the same order; the others do not move", () => {
    let c = A.addNote(visit(), TODAY, "right clock", NOW - 5 * DAY);
    c = A.recordReceipt(c, "ss", 500, TODAY, false, WRONG);
    c = A.addNote(c, TODAY, "still wrong", WRONG + 1000);
    const back = read(doc([c])).claims[0]!;
    expect(back.log.map((l) => l.t)).toEqual([NOW - 9 * DAY, NOW - 5 * DAY, NOW - 5 * DAY + 1, NOW - 5 * DAY + 2]);
    expect(back.mod).toBe(NOW - 5 * DAY + 2);
    expect(back.items[0]!.at!.money).toBe(NOW - 5 * DAY + 1); // still the time of its journal entry: the merge relies on it
    expect(back.items[0]!.received).toBe(500);
    // The next action carries the date of the day again.
    expect(A.addNote(back, TODAY, "now", NOW).mod).toBe(NOW);
  });
  it("nothing below a year ahead is touched, and nothing at all when the clock of this device is the wrong one", () => {
    const soon = visit();
    soon.mod = NOW + 300 * DAY;
    expect(settleClaimTimes(soon, NOW)).toBe(soon);
    const c = visit();
    expect(settleClaimTimes(c, 0)).toBe(c); // this device believes it is 1970: every time of the data is "ahead"
    expect(settleTime(NOW, 0)).toBe(NOW);
  });
  it("an expense entirely entered with the wrong clock keeps its day and hour in a possible year", () => {
    const c = claim({ id: "a", mod: WRONG, log: [{ t: WRONG, text: "Expense created" }] });
    const back = settleClaimTimes(c, NOW);
    expect(back.mod).toBeLessThanOrEqual(NOW);
    expect(back.mod).toBeGreaterThan(NOW - 366 * DAY);
    expect(back.log[0]!.t).toBe(back.mod);
  });
  it("one device with a wrong clock does not win for ten years", () => {
    const start = visit();
    const wrong = A.editClaim(start, input(start, { amount: 1111 }), WRONG);
    const right = A.editClaim(start, input(start, { amount: 2222 }), NOW - DAY);
    const merged = mergeDocs(doc([right]), read(doc([wrong]))).claims[0]!;
    expect(merged.amount).toBe(2222);
    expect(merged.log).toHaveLength(3); // the history keeps both
  });
  it("two devices bring the same entry back to the same time, whatever the day: no payment counts twice", () => {
    const paid = A.recordReceipt(visit(), "ss", 500, TODAY, false, WRONG);
    const here = read(doc([paid]));
    vi.setSystemTime(NOW + 40 * DAY);
    const there = read(doc([paid]));
    const m = mergeDocs(here, there).claims[0]!;
    expect(m).toEqual(here.claims[0]);
    expect(m.items[0]!.received).toBe(500);
    expect(m.log).toHaveLength(2);
  });
  it("a budget, a recurring expense or a deletion dated far ahead counts as changed tomorrow", () => {
    const b = { id: "b", kind: "monthly" as const, scope: "all", amount: 100, mod: WRONG };
    const r = { id: "r", label: "Gym", category: "other" as const, subcategory: "", beneficiary: "", project: "", amount: 100, frequency: "monthly" as const, start: "2026-01-01", end: "", from: "2026-01-01", paused: false, mod: WRONG };
    const d = read(doc([], { budgets: [b], recurring: [r], deleted: { x: WRONG } }));
    expect([d.budgets![0]!.mod, d.recurring![0]!.mod, d.deleted.x]).toEqual([NOW + DAY, NOW + DAY, NOW + DAY]);
  });
  it("a deletion always comes after the last change of the expense, even one dated in the future", () => {
    const c = claim({ id: "a", mod: NOW + 30 * DAY });
    const gone = A.deleteClaim(doc([c]), "a", NOW);
    expect(mergeDocs(gone, doc([c])).claims).toEqual([]);
  });
});

function input(c: Claim, p: Partial<A.ClaimInput>): A.ClaimInput {
  return { ...c, ...p, items: c.items };
}

describe("deletions", () => {
  it("are all kept below the limit, whatever their age: an old backup must not bring an expense back", () => {
    const old = doc([], { deleted: { a: at("2001-01-01") } });
    expect(mergeDocs(old, doc([claim({ id: "a", mod: 1 })])).claims).toEqual([]);
    const d = { a: 1, b: 2 };
    expect(capDeletions(d, [], 2)).toBe(d);
  });
  it("beyond it the oldest go first, but never those of a recurring expense that still exists", () => {
    const deleted = { old: 1, "rec:r1:2020-01-05": 2, "rec:gone:2020-01-05": 3, recent: 9, newer: 10 };
    expect(Object.keys(capDeletions(deleted, [{ id: "r1" } as never], 3)).sort()).toEqual(["newer", "rec:r1:2020-01-05", "recent"]);
  });
  it("a file with impossible values in them is cleaned", () => {
    expect(readDoc({ version: 3, claims: [], deleted: { a: 5, b: "x", c: -1, d: 1e300 } }, TODAY).deleted).toEqual({ a: 5 });
  });
});

describe("importing", () => {
  it("counts budgets and recurring expenses: a file with only these is not 'nothing new'", () => {
    const b = { id: "b", kind: "monthly" as const, scope: "all", amount: 100, mod: 5 };
    const here = doc([]);
    expect(importBackup(here, doc([], { budgets: [b] }))).toMatchObject({ added: 0, updated: 0, removed: 0, extras: 1 });
    const withB = doc([], { budgets: [b] });
    expect(importBackup(withB, withB).extras).toBe(0);
    expect(importBackup(withB, doc([], { budgets: [{ ...b, amount: 200, mod: 6 }] })).extras).toBe(1);
    expect(importBackup(withB, doc([], { deleted: { b: 9 } })).extras).toBe(1);
  });
  it("corrects a year typed with two digits, drops an impossible one, and names the expenses", () => {
    expect(cleanDate("0026-03-01")).toBe("2026-03-01");
    expect(cleanDate("2028-02-29")).toBe("2028-02-29");
    for (const bad of ["1626-03-01", "2206-03-01", "2026-02-30", "", null, 5]) expect(cleanDate(bad)).toBe("");
    const file = { version: 3, claims: [
      claim({ id: "a", label: "Typed 26", items: [item({ due: "0026-03-01" })] }),
      claim({ id: "b", label: "Far away", date: "2206-03-01", returnBy: "2300-01-01" }),
      claim({ id: "c", label: "Fine" }),
    ] };
    expect(oddDates(file)).toEqual(["Typed 26", "Far away"]);
    const [a, b] = readDoc(file, TODAY).claims;
    expect(a!.items[0]!.due).toBe("2026-03-01");
    expect(b).toMatchObject({ date: "2100-12-31", returnBy: "" });
    expect(oddDates({ claims: "?" })).toEqual([]);
    expect(oddDates(null)).toEqual([]);
  });
  it("an expense cannot be entered with a date beyond the limits", () => {
    const c = claim();
    expect(() => A.createClaim(input(c, { date: "2101-01-01" }), NOW)).toThrow();
    expect(() => A.createClaim(input(c, { date: "1949-12-31" }), NOW)).toThrow();
  });
});
