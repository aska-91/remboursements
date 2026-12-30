import { describe, expect, it } from "vitest";
import { liveSummary, quickClaim } from "../src/domain/live";
import type { Budget } from "../src/domain/types";
import { claim, item, NOW, TODAY } from "./fixtures";

// TODAY = 2026-06-15; the previous month is May (31 days).
const g = (date: string, amount: number, p: Parameters<typeof claim>[0] = {}) => claim({ category: "groceries", date, amount, items: [], subcategory: "Food", ...p });
const budget = (scope: string, amount: number): Budget => ({ id: `m-${scope}`, kind: "monthly", scope, amount, mod: 1 });

describe("this month so far", () => {
  const claims = [g("2026-06-02", 4000), g("2026-06-15", 1000), g("2026-06-20", 9999), g("2026-05-03", 3000), g("2026-05-20", 2000), g("2026-04-30", 7777)];
  const s = liveSummary(claims, [], "groceries", TODAY);
  it("counts what was paid this month up to today, and compares with the same days of last month", () => {
    expect(s.paid).toBe(5000); // 40 + 10; the 20th is still ahead
    expect(s.count).toBe(2);
    expect(s.previousToDate).toBe(3000); // 1 to 15 May
    expect(s.previousTotal).toBe(5000);
    expect(s.changePercent).toBe(67);
  });
  it("gives no percentage when last month had nothing to compare to", () => {
    expect(liveSummary([g("2026-06-02", 100)], [], "groceries", TODAY).changePercent).toBeNull();
  });
  it("has a running total per day: this month up to today, last month over its whole length", () => {
    expect(s.days).toHaveLength(30);
    expect(s.days[0]).toEqual({ day: 1, current: 0, previous: 0 });
    expect(s.days[1]).toEqual({ day: 2, current: 4000, previous: 0 });
    expect(s.days[14]).toEqual({ day: 15, current: 5000, previous: 3000 });
    expect(s.days[15]).toEqual({ day: 16, current: null, previous: 3000 });
    expect(s.days[29]).toEqual({ day: 30, current: null, previous: 5000 });
  });
});

describe("what is counted", () => {
  it("ignores cancelled expenses and other families, unless everything is asked for", () => {
    const claims = [g("2026-06-02", 1000), g("2026-06-03", 5000, { cancelled: true }), claim({ category: "family", date: "2026-06-04", amount: 700, items: [] })];
    expect(liveSummary(claims, [], "groceries", TODAY).paid).toBe(1000);
    expect(liveSummary(claims, [], "all", TODAY).paid).toBe(1700);
  });
  it("shows what stays at your expense separately from what was paid", () => {
    const care = claim({ category: "gp", date: "2026-06-05", amount: 3000, items: [item({ expected: 2000, received: 2000, receivedDate: "2026-06-08" })] });
    const s = liveSummary([care], [], "health", TODAY);
    expect([s.paid, s.outOfPocket]).toEqual([3000, 1000]);
  });
  it("handles the 31st of a month after a shorter one", () => {
    const s = liveSummary([g("2026-04-30", 800), g("2026-05-31", 100)], [], "groceries", "2026-05-31");
    expect(s.previousToDate).toBe(800); // April has 30 days: the whole month
    expect(s.days).toHaveLength(31);
  });
});

describe("budget, breakdown and latest", () => {
  it("attaches the monthly budget of the family, or of everything", () => {
    const claims = [g("2026-06-02", 9000)];
    expect(liveSummary(claims, [budget("groceries", 10000)], "groceries", TODAY).budget).toMatchObject({ spent: 9000, level: "near" });
    expect(liveSummary(claims, [budget("groceries", 10000)], "family", TODAY).budget).toBeNull();
    expect(liveSummary(claims, [budget("all", 5000)], "all", TODAY).budget).toMatchObject({ level: "over" });
  });
  it("breaks down by sub-category (accents and case ignored, the biggest first), and by type of care for health", () => {
    const claims = [g("2026-06-01", 1000, { subcategory: "Hygiène" }), g("2026-06-02", 500, { subcategory: "hygiene" }), g("2026-06-03", 3000), g("2026-06-04", 200, { subcategory: "" })];
    const lines = liveSummary(claims, [], "groceries", TODAY).breakdown;
    expect(lines.map((l) => [l.label, l.amount, l.count])).toEqual([["Food", 3000, 1], ["Hygiène", 1500, 2], ["", 200, 1]]);
    const care = liveSummary([claim({ category: "gp", date: "2026-06-05", amount: 100, items: [] }), claim({ category: "pharmacy", date: "2026-06-06", amount: 300, items: [] })], [], "health", TODAY).breakdown;
    expect(care.map((l) => [l.label, l.isCategory])).toEqual([["pharmacy", true], ["gp", true]]);
  });
  it("lists the five latest, newest first", () => {
    const claims = Array.from({ length: 7 }, (_, i) => g(`2026-06-0${i + 1}`, 100 + i, { id: `x${i}` }));
    expect(liveSummary(claims, [], "groceries", TODAY).recent.map((c) => c.id)).toEqual(["x6", "x5", "x4", "x3", "x2"]);
  });
});

describe("quick entry", () => {
  it("creates an ordinary expense with no refund line", () => {
    const c = quickClaim({ group: "groceries", amount: 1250, subcategory: "Food", label: "Market", beneficiary: "Anna", date: TODAY }, NOW);
    expect(c).toMatchObject({ category: "groceries", amount: 1250, label: "Market", subcategory: "Food", beneficiary: "Anna", date: TODAY, items: [], archived: false, cancelled: false });
    expect(c.log).toHaveLength(1);
  });
  it("shopping becomes a kept purchase", () => {
    expect(quickClaim({ group: "shopping", amount: 100, subcategory: "", label: "Shirt", beneficiary: "", date: TODAY }, NOW).category).toBe("purchase");
  });
  it("refuses a missing amount, a missing label, or a date out of range", () => {
    const ok = { group: "groceries" as const, amount: 100, subcategory: "", label: "X", beneficiary: "", date: TODAY };
    for (const bad of [{ amount: 0 }, { amount: 1.5 }, { amount: 2e9 }, { label: " " }, { date: "1900-01-01" }]) expect(() => quickClaim({ ...ok, ...bad }, NOW)).toThrow();
  });
});
