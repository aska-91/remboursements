import { describe, expect, it } from "vitest";
import { budgetAlerts, budgetStatus, budgetStatuses, costOf, deleteBudget, saveBudget } from "../src/domain/budget";
import { mergeDocs, normalizeBudgets } from "../src/domain/data";
import type { Budget, Doc } from "../src/domain/types";
import { claim, item, NOW, TODAY } from "./fixtures";

// TODAY is in 2026-06 (see fixtures).
const MONTH = TODAY.slice(0, 7);
const monthly = (scope: string, amount: number): Budget => ({ id: `m-${scope}`, kind: "monthly", scope, amount, mod: 1 });
const project = (scope: string, amount: number): Budget => ({ id: `p-${scope}`, kind: "project", scope, amount, mod: 1 });
const inMonth = (day: string) => `${MONTH}-${day}`;
const doc = (budgets: Budget[] = []): Doc => ({ version: 3, claims: [], budgets, deleted: {} });

describe("what an expense costs", () => {
  it("is what stays at your expense once refunds are received or expected", () => {
    expect(costOf(claim({ category: "groceries", amount: 5000, items: [] }), TODAY)).toBe(5000);
    expect(costOf(claim({ category: "gp", amount: 3000, items: [item({ expected: 2000, received: 2000, receivedDate: TODAY }), item({ expected: 900 })] }), TODAY)).toBe(100);
  });
  it("never goes below zero", () => {
    expect(costOf(claim({ amount: 1000, items: [item({ expected: 2000, received: 2000, receivedDate: TODAY })] }), TODAY)).toBe(0);
  });
});

describe("monthly budgets", () => {
  const claims = [
    claim({ id: "a", category: "groceries", amount: 6000, date: inMonth("02"), items: [] }),
    claim({ id: "b", category: "groceries", amount: 3000, date: inMonth("10"), items: [] }),
    claim({ id: "c", category: "groceries", amount: 9900, date: "2026-01-10", items: [] }), // other month
    claim({ id: "d", category: "family", amount: 5000, date: inMonth("03"), items: [] }), // other family
    claim({ id: "e", category: "groceries", amount: 7000, date: inMonth("04"), items: [], cancelled: true }),
  ];
  it("counts the current month of one family only, ignoring cancelled expenses", () => {
    const s = budgetStatus(monthly("groceries", 20000), claims, TODAY);
    expect(s).toMatchObject({ spent: 9000, limit: 20000, level: "ok", month: MONTH, count: 2 });
  });
  it("'all' counts every family", () => {
    expect(budgetStatus(monthly("all", 20000), claims, TODAY).spent).toBe(14000);
  });
  it("is ok below 80%, near from 80% up to the limit (included), over beyond it", () => {
    const level = (limit: number) => budgetStatus(monthly("groceries", limit), claims, TODAY).level;
    expect(level(12000)).toBe("ok"); // 75%
    expect(level(11000)).toBe("near"); // 81.8%
    expect(level(9000)).toBe("near"); // exactly the limit: used up, not exceeded
    expect(level(8999)).toBe("over");
  });
});

describe("campaign / trip budgets", () => {
  const claims = [
    claim({ id: "a", category: "travel", amount: 10000, date: "2026-02-01", items: [], project: "Summer holiday" }),
    claim({ id: "b", category: "purchase", amount: 5000, date: "2026-05-01", items: [], project: "  summer HOLIDAY " }), // same campaign
    claim({ id: "c", category: "travel", amount: 4000, date: "2026-05-02", items: [], project: "Winter" }),
    claim({ id: "d", category: "travel", amount: 6000, date: "2026-05-03", items: [], project: "Summer holiday", cancelled: true }),
    claim({ id: "e", category: "travel", amount: 3000, date: "2026-05-04", items: [] }), // no project
  ];
  it("counts every month, whatever the case or accents, without cancelled expenses", () => {
    expect(budgetStatus(project("Summer Holiday", 16000), claims, TODAY)).toMatchObject({ spent: 15000, level: "near", month: "", count: 2 });
  });
  it("a grant that is expected lowers the cost", () => {
    const c = [claim({ category: "travel", amount: 10000, project: "Trip", items: [item({ source: "grant", expected: 6000 })] })];
    expect(budgetStatus(project("Trip", 5000), c, TODAY)).toMatchObject({ spent: 4000, level: "near" });
  });
});

describe("lists and alerts", () => {
  it("puts over before near before ok, then the most used first; alerts keep only over and near", () => {
    const claims = [claim({ category: "groceries", amount: 9000, date: inMonth("02"), items: [] }), claim({ category: "family", amount: 1000, date: inMonth("02"), items: [], project: "Gifts" })];
    const list = budgetStatuses(claims, [monthly("family", 100000), monthly("groceries", 8000), project("Gifts", 1200)], TODAY);
    expect(list.map((x) => [x.budget.scope, x.level])).toEqual([["groceries", "over"], ["Gifts", "near"], ["family", "ok"]]);
    expect(budgetAlerts(list).map((x) => x.budget.scope)).toEqual(["groceries", "Gifts"]);
  });
});

describe("saving and deleting budgets", () => {
  it("adds one budget per family and per campaign: saving again changes the amount", () => {
    let d = saveBudget(doc(), { kind: "monthly", scope: "groceries", amount: 40000 }, NOW);
    d = saveBudget(d, { kind: "monthly", scope: "groceries", amount: 30000 }, NOW);
    d = saveBudget(d, { kind: "project", scope: "Summer holiday", amount: 90000 }, NOW);
    d = saveBudget(d, { kind: "project", scope: " summer  Holiday", amount: 95000 }, NOW);
    expect(d.budgets!.map((b) => [b.kind, b.scope, b.amount])).toEqual([["monthly", "groceries", 30000], ["project", "summer Holiday", 95000]]);
  });
  it("refuses a zero limit, an unknown family and an empty campaign", () => {
    expect(() => saveBudget(doc(), { kind: "monthly", scope: "groceries", amount: 0 }, NOW)).toThrow();
    expect(() => saveBudget(doc(), { kind: "monthly", scope: "nope", amount: 100 }, NOW)).toThrow();
    expect(() => saveBudget(doc(), { kind: "project", scope: "  ", amount: 100 }, NOW)).toThrow();
  });
  it("a deletion survives merging an older copy; a newer edit on another device wins over it", () => {
    const base = saveBudget(doc(), { kind: "monthly", scope: "all", amount: 50000 }, 100);
    const id = base.budgets![0]!.id;
    const gone = deleteBudget(base, id, 200);
    expect(mergeDocs(gone, base).budgets).toEqual([]);
    expect(mergeDocs(base, gone).budgets).toEqual([]);
    const edited = { ...base, budgets: [{ ...base.budgets![0]!, amount: 1, mod: 300 }] };
    expect(mergeDocs(gone, edited).budgets).toHaveLength(1);
  });
  it("reads only valid budgets from stored or imported data", () => {
    expect(normalizeBudgets([
      { id: "ok", kind: "monthly", scope: "all", amount: 100, mod: 1 },
      { id: "p", kind: "project", scope: "Trip", amount: 100.4, mod: 2 },
      { id: "bad1", kind: "monthly", scope: "nope", amount: 100 },
      { id: "bad2", kind: "monthly", scope: "all", amount: 0 },
      { kind: "monthly", scope: "all", amount: 100 },
      "junk",
    ]).map((b) => [b.id, b.amount])).toEqual([["ok", 100], ["p", 100]]);
    expect(normalizeBudgets(undefined)).toEqual([]);
  });
});
