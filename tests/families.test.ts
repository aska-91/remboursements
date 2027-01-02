import { describe, expect, it } from "vitest";
import * as A from "../src/domain/actions";
import { normalizeClaim, readDoc, upgradeClaim } from "../src/domain/data";
import { listClaims, matchesSearch } from "../src/domain/list";
import { ALL_FILTER, beneficiaryChoices, buildReport, reportClaims } from "../src/domain/report";
import { claimStatus } from "../src/domain/status";
import { CATEGORIES, GROUPS, categoriesOf, groupOf, type Category } from "../src/domain/types";
import { buildReportCsv } from "../src/export/reportCsv";
import { setLang } from "../src/domain/locale";
import { claim, item, NOW, TODAY } from "./fixtures";

const input = (p: Partial<A.ClaimInput> = {}): A.ClaimInput => ({
  date: TODAY, label: "Thing", category: "groceries", store: "", practitioner: "", subcategory: "", beneficiary: "", project: "", amount: 4000, ref: "", notes: "",
  returnBy: "", returnedDate: "", tracking: "", refundMode: "original_payment", needsRequest: false, claimBy: "", sentDate: "", items: [], ...p,
});

describe("families and categories", () => {
  it("every category belongs to one of the eight families, and every family has at least one category", () => {
    expect(GROUPS).toEqual(["health", "shopping", "travel", "family", "groceries", "dining", "leisure", "other"]);
    for (const c of CATEGORIES) expect(GROUPS).toContain(groupOf(c));
    for (const g of GROUPS) expect(categoriesOf(g).length).toBeGreaterThan(0);
    for (const g of GROUPS) for (const c of categoriesOf(g)) expect(groupOf(c)).toBe(g);
    // The union of the families' categories is exactly the list of categories.
    expect(new Set(GROUPS.flatMap((g) => categoriesOf(g)))).toEqual(new Set(CATEGORIES));
  });
  it("care covers physiotherapy and the health insurance fee; shopping has a kept purchase and a return", () => {
    expect(categoriesOf("health")).toEqual(expect.arrayContaining(["physio", "insurance"]));
    expect(categoriesOf("shopping")).toEqual(["purchase", "item_return"]);
    expect(groupOf("physio")).toBe("health");
    expect(groupOf("purchase")).toBe("shopping");
  });
});

describe("refund lines are optional", () => {
  it("only care (except the insurance fee) and returns start with lines", () => {
    const lines = (c: Category) => A.defaultItems(c, TODAY, 1000).map((i) => i.source);
    expect(lines("gp")).toEqual(["social_security", "mutuelle"]);
    expect(lines("physio")).toEqual(["social_security", "mutuelle"]);
    expect(lines("item_return")).toEqual(["retailer"]);
    for (const c of ["insurance", "purchase", "travel", "family", "groceries", "dining", "leisure", "other"] as const) expect(lines(c), c).toEqual([]);
  });
  it("a line added by hand starts with the source that fits the family", () => {
    expect(A.defaultSource("travel")).toBe("grant");
    expect(A.defaultSource("gp")).toBe("mutuelle");
    expect(A.defaultSource("item_return")).toBe("retailer");
    expect(A.defaultSource("groceries")).toBe("other");
  });
  it("a trip grant is expected 30 days after the expense", () => {
    expect(A.defaultDue("grant", "2026-06-01", "travel")).toBe("2026-07-01");
  });
  it("a groceries expense without lines is 'no refund expected', visible with what is in progress for a week, then done", () => {
    const c = A.createClaim(input(), NOW);
    expect(claimStatus(c, TODAY)).toBe("no_refund");
    const q = (filter: "in_progress" | "done", today: string) => listClaims([c], { filter, search: "", category: "all" }, today).length;
    expect([q("in_progress", TODAY), q("done", TODAY)]).toEqual([1, 0]);
    expect([q("in_progress", "2026-06-21"), q("done", "2026-06-21")]).toEqual([1, 0]);
    expect([q("in_progress", "2026-06-22"), q("done", "2026-06-22")]).toEqual([0, 1]);
  });
  it("a refund line added later turns it back into a normal expense to follow", () => {
    const c = A.createClaim(input({ category: "travel", subcategory: "Hotel", items: [{ id: "g1", source: "grant", expected: 15000, due: "2026-07-01" }] }), NOW);
    expect(claimStatus(c, TODAY)).toBe("pending");
    expect(claimStatus(c, "2026-08-01")).toBe("late");
  });
});

describe("what an expense keeps, by family", () => {
  it("a kept purchase keeps its store (not required), a return needs one", () => {
    expect(A.createClaim(input({ category: "purchase", store: " IKEA " }), NOW).store).toBe("IKEA");
    expect(A.createClaim(input({ category: "purchase" }), NOW).store).toBe("");
    expect(() => A.createClaim(input({ category: "item_return", store: " " }), NOW)).toThrow("Store");
  });
  it("travel, family and groceries keep their sub-category; health never does", () => {
    for (const category of ["travel", "family", "groceries", "dining", "leisure", "other", "purchase"] as const) {
      expect(A.createClaim(input({ category, subcategory: " Fuel " }), NOW).subcategory, category).toBe("Fuel");
    }
    expect(A.createClaim(input({ category: "gp", subcategory: "Fuel", items: A.defaultItems("gp", TODAY, 1) }), NOW).subcategory).toBe("");
  });
  it("the beneficiary is kept for every family, trimmed, and copied with the expense", () => {
    for (const category of ["gp", "purchase", "travel", "family", "groceries", "dining", "leisure", "other"] as const) {
      expect(A.createClaim(input({ category, beneficiary: "  Léa " }), NOW).beneficiary, category).toBe("Léa");
    }
    const c = A.createClaim(input({ category: "family", beneficiary: "Léa" }), NOW);
    expect(A.copyInput(c, TODAY).beneficiary).toBe("Léa");
    expect(A.editClaim(c, input({ category: "family", beneficiary: "Dad" }), NOW + 1).beneficiary).toBe("Dad");
  });
});

describe("older data", () => {
  it("a record saved before the beneficiary existed reads with an empty one, and keeps its category", () => {
    const old = { id: "x", date: "2026-01-02", label: "Old", category: "other", amount: 500, items: [], log: [], mod: 1 };
    const c = normalizeClaim(old, false, "2026-01-01");
    expect(c.beneficiary).toBe("");
    expect(c.category).toBe("other");
    expect(upgradeClaim(old as never).beneficiary).toBe("");
  });
  it("an unknown category or source still falls back safely", () => {
    const c = normalizeClaim({ id: "y", category: "zzz", items: [{ source: "zzz", expected: 5 }] }, false, "2026-01-01");
    expect(c.category).toBe("other");
    expect(c.items[0]!.source).toBe("other");
    expect(normalizeClaim({ id: "z", items: [{ source: "grant" }] }, false, "2026-01-01").items[0]!.source).toBe("grant");
  });
});

describe("history by family and by person", () => {
  const claims = [
    claim({ id: "a", category: "groceries", subcategory: "Food", beneficiary: "", project: "", amount: 6000, items: [], date: "2026-05-02" }),
    claim({ id: "b", category: "family", subcategory: "Gift", beneficiary: "Léa", amount: 4500, items: [], date: "2026-05-10" }),
    claim({ id: "c", category: "travel", subcategory: "Hotel", beneficiary: "léa ", amount: 21000, items: [item({ source: "grant", expected: 15000, due: "2026-07-01" })], date: "2026-05-12" }),
    claim({ id: "d", category: "gp", practitioner: "Dr Martin", beneficiary: "Dad", amount: 3000, date: "2026-05-20" }),
  ];
  it("filters by person across families, ignoring case and accents", () => {
    expect(reportClaims(claims, { ...ALL_FILTER, beneficiary: "lea" }).map((c) => c.id).sort()).toEqual(["b", "c"]);
  });
  it("lists the people once, however they were written", () => {
    expect(beneficiaryChoices(claims).map((b) => b.key).sort()).toEqual(["", "dad", "lea"]);
  });
  it("travel, family and groceries each have their own breakdowns", () => {
    const dims = (g: "travel" | "family" | "groceries" | "dining" | "leisure") => buildReport(claims, { ...ALL_FILTER, group: g }, TODAY).breakdowns.map((b) => b.dimension);
    expect(dims("travel")).toEqual(["subcategory", "beneficiary"]);
    expect(dims("family")).toEqual(["beneficiary", "subcategory"]);
    for (const g of ["groceries", "dining", "leisure"] as const) expect(dims(g)).toEqual(["subcategory", "beneficiary"]);
  });
  it("a sub-category filter works in the new families", () => {
    const f = { ...ALL_FILTER, group: "travel" as const, subcategory: "hotel" };
    expect(reportClaims(claims, f).map((c) => c.id)).toEqual(["c"]);
    expect(reportClaims(claims, { ...f, subcategory: "fuel" })).toEqual([]);
  });
  it("totals count what was paid, even when no refund is expected", () => {
    const r = buildReport(claims, { ...ALL_FILTER, group: "groceries" }, TODAY);
    expect(r.totals).toMatchObject({ count: 1, advanced: 6000, received: 0, remaining: 0, outOfPocket: 6000 });
  });
  it("search finds the person", () => {
    expect(listClaims(claims, { filter: "all", search: "léa", category: "all" }, TODAY).map((c) => c.id).sort()).toEqual(["b", "c"]);
  });
  it("the classified list has one dated row per expense, with family, names and the person", () => {
    setLang("en");
    const csv = buildReportCsv(buildReport(claims, ALL_FILTER, TODAY, false), TODAY).replace("﻿", "").split("\r\n").filter(Boolean);
    expect(csv).toHaveLength(5);
    const head = csv[0]!.split(";");
    expect(head).toEqual(expect.arrayContaining(["Date", "Family", "For", "Sub-category", "Paid"]));
    const row = csv.find((l) => l.includes("Gift") || l.includes(";Léa;"))!.split(";");
    expect(row[head.indexOf("For")]).toBe("Léa");
    expect(row[1]).toBe("Family");
    expect(csv.some((l) => l.split(";").at(-5) === "No refund expected")).toBe(true);
  });
});

describe("audit fixes", () => {
  const base = { label: "X", category: "other" as const, store: "", practitioner: "", subcategory: "", beneficiary: "", project: "", amount: 1000, ref: "", notes: "", returnBy: "", returnedDate: "", tracking: "", sentDate: "", refundMode: "original_payment" as const, needsRequest: false, claimBy: "", items: [] };
  it("refuses a date outside a sane range instead of silently replacing it later", () => {
    expect(() => A.createClaim({ ...base, date: "0026-12-28" }, NOW)).toThrow(/range/);
    expect(() => A.createClaim({ ...base, date: "9999-12-01" }, NOW)).toThrow(/range/);
    expect(() => A.createClaim({ ...base, date: "2026-12-28" }, NOW)).not.toThrow();
  });
  it("search ignores accents and case", () => {
    expect(matchesSearch(claim({ beneficiary: "Léa" }), "lea")).toBe(true);
    expect(matchesSearch(claim({ label: "Vétérinaire" }), "VETERINAIRE")).toBe(true);
  });
  it("refuses a backup written by a newer version instead of misreading it", () => {
    expect(() => readDoc({ version: 6, claims: [] }, TODAY)).toThrow(/newer/);
  });
});
