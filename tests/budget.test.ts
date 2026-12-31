import { describe, expect, it } from "vitest";
import { budgetAlerts, budgetStatus, budgetStatuses, deleteBudget, saveBudget } from "../src/domain/budget";
import { mergeDocs, normalizeBudgets } from "../src/domain/data";
import { setLang } from "../src/domain/locale";
import { ambiguousAmount, understood, parseAmount, parseTypedAmount } from "../src/domain/money";
import { matchesSearch } from "../src/domain/list";
import { backupReminder } from "../src/domain/reminder";
import type { Budget, Doc } from "../src/domain/types";
import { outOfPocket } from "../src/domain/status";
import { claim, item, NOW, TODAY } from "./fixtures";

// TODAY is in 2026-06 (see fixtures).
const MONTH = TODAY.slice(0, 7);
const monthly = (scope: string, amount: number): Budget => ({ id: `m-${scope}`, kind: "monthly", scope, amount, mod: 1 });
const project = (scope: string, amount: number): Budget => ({ id: `p-${scope}`, kind: "project", scope, amount, mod: 1 });
const inMonth = (day: string) => `${MONTH}-${day}`;
const doc = (budgets: Budget[] = []): Doc => ({ version: 3, claims: [], budgets, deleted: {} });

describe("what an expense costs", () => {
  it("is what stays at your expense once refunds are received or expected", () => {
    expect(outOfPocket(claim({ category: "groceries", amount: 5000, items: [] }), TODAY)).toBe(5000);
    expect(outOfPocket(claim({ category: "gp", amount: 3000, items: [item({ expected: 2000, received: 2000, receivedDate: TODAY }), item({ expected: 900 })] }), TODAY)).toBe(100);
  });
  it("never goes below zero", () => {
    expect(outOfPocket(claim({ amount: 1000, items: [item({ expected: 2000, received: 2000, receivedDate: TODAY })] }), TODAY)).toBe(0);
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

describe("editing a budget by id", () => {
  const two = () => {
    let d = saveBudget(doc(), { kind: "project", scope: "Summer", amount: 1000 }, 100);
    d = saveBudget(d, { kind: "project", scope: "Winter", amount: 2000 }, 100);
    return d;
  };
  it("renaming a campaign changes that budget instead of adding another", () => {
    const d = two();
    const id = d.budgets!.find((b) => b.scope === "Summer")!.id;
    const r = saveBudget(d, { id, kind: "project", scope: "Autumn", amount: 1500 }, 200);
    expect(r.budgets!.map((b) => [b.scope, b.amount]).sort()).toEqual([["Autumn", 1500], ["Winter", 2000]]);
  });
  it("renaming onto a campaign that already has a budget is refused", () => {
    const d = two();
    const id = d.budgets!.find((b) => b.scope === "Summer")!.id;
    expect(() => saveBudget(d, { id, kind: "project", scope: " winter ", amount: 1 + 1 }, 200)).toThrow(/already/);
  });
});

describe("merging keeps one budget per scope", () => {
  it("the most recent wins on every device, the other is recorded as deleted", () => {
    const x = { id: "a", kind: "monthly" as const, scope: "all", amount: 100, mod: 10 };
    const y = { id: "b", kind: "monthly" as const, scope: "all", amount: 200, mod: 20 };
    const m1 = mergeDocs(doc([x]), doc([y]));
    const m2 = mergeDocs(doc([y]), doc([x]));
    expect(m1.budgets).toEqual([y]);
    expect(m2.budgets).toEqual([y]);
    expect(m1.deleted.a).toBeGreaterThan(10);
    expect(mergeDocs(m1, doc([x])).budgets).toEqual([y]); // the loser does not come back
  });
  it("on a tie the larger id wins, the same everywhere", () => {
    const x = { id: "a", kind: "project" as const, scope: "Trip", amount: 100, mod: 10 };
    const y = { id: "b", kind: "project" as const, scope: "trip", amount: 200, mod: 10 };
    expect(mergeDocs(doc([x]), doc([y])).budgets).toEqual([y]);
    expect(mergeDocs(doc([y]), doc([x])).budgets).toEqual([y]);
  });
});

describe("a campaign lost by an older version of the app", () => {
  it("is restored from the other copy when both have the same modification time", () => {
    const withProject = claim({ id: "k", project: "Summer", mod: 5 });
    const stripped = { ...withProject, project: "" };
    const a: Doc = { version: 3, claims: [stripped], budgets: [], deleted: {} };
    const b: Doc = { version: 3, claims: [withProject], budgets: [], deleted: {} };
    expect(mergeDocs(a, b).claims[0]!.project).toBe("Summer");
    expect(mergeDocs(b, a).claims[0]!.project).toBe("Summer");
    // A deliberate clear is a newer modification and wins.
    expect(mergeDocs(a === a ? { ...a, claims: [{ ...stripped, mod: 6 }] } : a, b).claims[0]!.project).toBe("");
  });
});

describe("amounts typed by a person", () => {
  it.each(["0,125", "0.500"])("refuses a fraction of a cent, %s, instead of reading it as hundreds of euros", (text) => expect(parseAmount(text)).toBeNull());
  it.each([[",50", 50], [".5", 50], ["12,", 1200], ["12.", 1200]])("is lenient about a separator at an end: %s", (text, cents) => expect(parseAmount(text as string)).toBe(cents));
  it.each([
    ["1500", 150000], ["1 500", 150000], ["1\u00a0500,50", 150050], ["1,500.50", 150050], ["1.250,50", 125050], ["1 250,50", 125050], ["1,500", 150000],
    ["12,5", 1250], ["12.50", 1250], ["€12", 1200], ["0,5", 50], ["1500,5", 150050], [" 40 ", 4000],
  ])("reads %s", (text, cents) => expect(parseAmount(text)).toBe(cents));
  it("reads an amount field: nothing is 0, what is not an amount is null", () => {
    expect(parseTypedAmount("  ")).toBe(0);
    expect(parseTypedAmount("1 250,50")).toBe(125050);
    expect(parseTypedAmount("€12.50")).toBe(1250);
    expect(parseTypedAmount("12,5,0")).toBeNull();
    expect(parseTypedAmount("99999999999")).toBeNull(); // beyond ten million euros: a slip
  });
  it.each(["", "abc", "12 50", "12 5", "1 2500", "12.505,5055", "12,5055", "1,500,50", "1.500.50", "1 500.000,50", "1,500500", "0 500", "12€505", "€12€50", "12,50€50"])("refuses %j rather than guess", (text) => expect(parseAmount(text)).toBeNull());
  it.each([["12€50", 1250], ["12 € 50", 1250], ["1 500€5", 150050], ["12,50 €", 1250], ["12€", 1200]])("the euro sign as a decimal mark, or at an end: %s", (text, cents) => expect(parseAmount(text)).toBe(cents));
  // One digit too many after the decimal mark of the language would make the amount a thousand times larger.
  it.each([["fr", "12,500", "12\u00a0500", "12,50"], ["fr", "1,859 €", "1\u00a0859", "1,85"], ["en", "12.500", "12,500", "12.50"], ["en", "€1.859", "1,859", "1.85"]] as const)("in %s, %s is refused, with what to type instead", (lang, text, thousands, decimals) => {
    setLang(lang);
    try {
      expect(parseAmount(text)).toBeNull();
      expect(parseTypedAmount(text)).toBeNull();
      expect(ambiguousAmount(text)).toEqual({ thousands, decimals });
      expect(parseAmount(thousands)).toBeGreaterThan(100000);
      expect(parseAmount(decimals)).toBeLessThan(2000);
    } finally { setLang("en"); }
  });
  it.each([["fr", "12.500", 1250000], ["fr", "1.250", 125000], ["en", "12,505", 1250500], ["en", "1,250", 125000]] as const)("in %s, the other mark separates thousands: %s, and the field shows it", (lang, text, cents) => {
    setLang(lang);
    try {
      expect(parseAmount(text)).toBe(cents);
      expect(understood(text)).toBe(cents);
    } finally { setLang("en"); }
  });
  it.each(["en", "fr"] as const)("in %s, a full group structure is read whatever the marks", (lang) => {
    setLang(lang);
    try {
      expect(["1 250,50", "1,250.50", "1.250,50", "1.234.567,89", "1,234,567.89", "12 505"].map((t) => parseAmount(t))).toEqual([125050, 125050, 125050, 123456789, 123456789, 1250500]);
      expect(["12,50", "1250", "1250,5", "abc", "12 50"].map(understood)).toEqual([null, null, null, null, null]); // nothing to confirm
    } finally { setLang("en"); }
  });
  it.each(["", "abc", "1,5,5", "-5", "1e3", "99999999999999999999"])("refuses %j", (text) => expect(parseAmount(text)).toBeNull());
});

describe("limits that make no sense", () => {
  it("refuses a limit above the maximum and ignores one read from data", () => {
    expect(() => saveBudget(doc(), { kind: "monthly", scope: "all", amount: 1_000_000_001 }, NOW)).toThrow();
    expect(normalizeBudgets([{ id: "x", kind: "monthly", scope: "all", amount: 1e300, mod: 1 }, { id: "y", kind: "monthly", scope: "all", amount: 0.3, mod: 1 }])).toEqual([]);
  });
});

describe("campaign in search, reminder and name matching", () => {
  it("search finds a campaign, and ’ equals '", () => {
    expect(matchesSearch(claim({ project: "Summer holiday" }), "holiday")).toBe(true);
    expect(budgetStatus(project("Vacances d'été", 1000), [claim({ amount: 500, items: [], project: "Vacances d’été" })], TODAY).spent).toBe(500);
  });
  it("a budget edited after the last backup is an unsaved change", () => {
    const base = { claims: [claim({ mod: 1000 })], backup: { lastBackupAt: 5000, snoozeUntil: null }, autosaveActive: false, demo: false, now: Date.UTC(2026, 5, 30) };
    expect(backupReminder(base)).toBeNull();
    expect(backupReminder({ ...base, budgets: [{ mod: Date.UTC(2026, 5, 1) }] })).not.toBeNull();
  });
});
