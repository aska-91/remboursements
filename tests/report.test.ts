import { describe, expect, it } from "vitest";
import * as A from "../src/domain/actions";
import { buildReport, monthlySeries, periodRange, practitionerChoices, reportClaims, storeChoices, subcategoryChoices, normKey, ALL_FILTER, type ReportFilter } from "../src/domain/report";
import { groupOf, type Category, type Claim } from "../src/domain/types";
import { claim, item, NOW, shop, TODAY } from "./fixtures";

const f = (p: Partial<ReportFilter>): ReportFilter => ({ ...ALL_FILTER, ...p });
const done = (cents: number) => [item({ expected: cents, received: cents })];

const claims = [
  claim({ id: "gp1", date: "2026-03-10", category: "gp", amount: 3000, items: [item({ expected: 2000, received: 2000 }), item({ expected: 900 })] }),
  claim({ id: "sp1", date: "2026-03-25", category: "specialist", amount: 6000, items: [item({ expected: 2500, received: 2500 })] }),
  claim({ id: "sp2", date: "2026-05-02", category: "specialist", amount: 5000, items: [item({ expected: 2000, received: 1000, writeOff: true })] }),
  claim({ id: "lab", date: "2026-05-20", category: "lab_tests", amount: 4000, items: done(3000) }),
  shop({ id: "dec1", date: "2026-02-01", store: "Decathlon", subcategory: "Sport", amount: 8000, returnedDate: "2026-02-05", items: [item({ source: "retailer", expected: 8000, received: 8000 })] }),
  shop({ id: "dec2", date: "2026-04-15", store: "décathlon ", subcategory: "sport", amount: 2500, returnedDate: "2026-04-18", items: [item({ source: "retailer", expected: 2500, received: 2500 })] }),
  shop({ id: "zara", date: "2026-04-20", store: "Zara", subcategory: "Clothes", amount: 4500, items: [item({ source: "retailer", expected: 4500 })] }),
  shop({ id: "old", date: "2025-12-01", store: "", amount: 1000, items: [item({ source: "retailer", expected: 1000 })] }),
  claim({ id: "oth", date: "2026-06-01", category: "other", subcategory: "Pets", amount: 2000, items: done(500) }),
  claim({ id: "gone", date: "2026-03-12", category: "gp", amount: 9999, cancelled: true }),
];
const ids = (cs: { id: string }[]) => cs.map((c) => c.id).sort();

describe("families", () => {
  it("health categories, shopping, other", () => {
    expect(["gp", "specialist", "pharmacy", "dental_optical", "lab_tests"].map((c) => groupOf(c as never))).toEqual(Array(5).fill("health"));
    expect(groupOf("item_return")).toBe("shopping");
    expect(groupOf("other")).toBe("other");
  });
});

describe("filters", () => {
  it("cancelled expenses are never part of a report", () => {
    expect(reportClaims(claims, ALL_FILTER).map((c) => c.id)).not.toContain("gone");
  });
  it("by family", () => {
    expect(ids(reportClaims(claims, f({ group: "health" })))).toEqual(["gp1", "lab", "sp1", "sp2"]);
    expect(ids(reportClaims(claims, f({ group: "shopping" })))).toEqual(["dec1", "dec2", "old", "zara"]);
    expect(ids(reportClaims(claims, f({ group: "other" })))).toEqual(["oth"]);
  });
  it("by health type", () => {
    expect(ids(reportClaims(claims, f({ group: "health", category: "specialist" })))).toEqual(["sp1", "sp2"]);
    expect(ids(reportClaims(claims, f({ group: "health", category: "lab_tests" })))).toEqual(["lab"]);
  });
  it("by store, ignoring case, accents and spaces; expenses without a store have their own key", () => {
    expect(normKey(" DÉCATHLON ")).toBe("decathlon");
    expect(ids(reportClaims(claims, f({ group: "shopping", store: "decathlon" })))).toEqual(["dec1", "dec2"]);
    expect(ids(reportClaims(claims, f({ group: "shopping", store: "" })))).toEqual(["old"]);
  });
  it("by sub-category", () => {
    expect(ids(reportClaims(claims, f({ group: "shopping", subcategory: "sport" })))).toEqual(["dec1", "dec2"]);
    expect(ids(reportClaims(claims, f({ group: "other", subcategory: "pets" })))).toEqual(["oth"]);
  });
  it("store and sub-category filters only apply to their own family", () => {
    expect(ids(reportClaims(claims, f({ group: "health", store: "zara", subcategory: "clothes" })))).toHaveLength(4);
  });
  it("period bounds are inclusive and use the expense date", () => {
    expect(ids(reportClaims(claims, f({ from: "2026-03-10", to: "2026-03-25" })))).toEqual(["gp1", "sp1"]);
    expect(ids(reportClaims(claims, f({ from: "2026-06-01" })))).toEqual(["oth"]);
    expect(ids(reportClaims(claims, f({ to: "2025-12-31" })))).toEqual(["old"]);
  });
});

describe("totals", () => {
  it("advanced, received, to receive and real cost for a store over a period", () => {
    const r = buildReport(claims, f({ group: "shopping", store: "decathlon", from: "2026-01-01", to: "2026-12-31" }), TODAY);
    expect(r.totals).toEqual({ count: 2, advanced: 10500, received: 10500, remaining: 0, outOfPocket: 0, upcoming: 0 });
    const z = buildReport(claims, f({ group: "shopping", store: "zara" }), TODAY);
    expect(z.totals).toEqual({ count: 1, advanced: 4500, received: 0, remaining: 4500, outOfPocket: 0, upcoming: 0 });
  });
  it("health: a gap accepted as out-of-pocket is part of the real cost", () => {
    const r = buildReport(claims, f({ group: "health", category: "specialist" }), TODAY);
    expect(r.totals).toEqual({ count: 2, advanced: 11000, received: 3500, remaining: 0, outOfPocket: 7500, upcoming: 0 });
  });
});

describe("breakdown and timeline", () => {
  it("shopping is split by store (spellings merged), biggest first", () => {
    const r = buildReport(claims, f({ group: "shopping" }), TODAY);
    expect(r.dimension).toBe("store");
    expect(r.breakdown.map((b) => [b.key, b.count, b.advanced])).toEqual([["decathlon", 2, 10500], ["zara", 1, 4500], ["", 1, 1000]]);
  });
  it("health is split by type, all families by family, other by sub-category", () => {
    expect(buildReport(claims, f({ group: "health" }), TODAY).breakdown.map((b) => b.key)).toEqual(["specialist", "lab_tests", "gp"]);
    expect(buildReport(claims, ALL_FILTER, TODAY).breakdown.map((b) => b.key).sort()).toEqual(["health", "other", "shopping"]);
    expect(buildReport(claims, f({ group: "other" }), TODAY).breakdown.map((b) => b.key)).toEqual(["pets"]);
  });
  it("timeline is grouped by month, newest first by default, with monthly totals", () => {
    const r = buildReport(claims, f({ group: "health" }), TODAY);
    expect(r.months.map((m) => [m.month, m.count, m.advanced])).toEqual([["2026-05", 2, 9000], ["2026-03", 2, 9000]]);
    expect(r.months[0]!.claims.map((c) => c.id)).toEqual(["lab", "sp2"]);
    const asc = buildReport(claims, f({ group: "health" }), TODAY, false);
    expect(asc.months.map((m) => m.month)).toEqual(["2026-03", "2026-05"]);
  });
  it("the month totals add up to the report total", () => {
    const r = buildReport(claims, ALL_FILTER, TODAY);
    expect(r.months.reduce((s, m) => s + m.advanced, 0)).toBe(r.totals.advanced);
    expect(r.breakdown.reduce((s, b) => s + b.outOfPocket, 0)).toBe(r.totals.outOfPocket);
  });
  it("empty result", () => {
    const r = buildReport(claims, f({ from: "2030-01-01" }), TODAY);
    expect(r.months).toEqual([]);
    expect(r.totals.count).toBe(0);
  });
});

describe("choices for suggestions and filters", () => {
  it("stores: one entry per store, most recent spelling, 'no store' last", () => {
    const cs = [
      shop({ store: "Decathlon", mod: 1 }), shop({ store: "décathlon", mod: 5 }), shop({ store: "Zara", mod: 2 }), shop({ store: "", mod: 9 }),
      shop({ store: "Gone", cancelled: true }), claim({ store: "Ignored" }),
    ];
    expect(storeChoices(cs)).toEqual([{ key: "decathlon", label: "décathlon", count: 2 }, { key: "zara", label: "Zara", count: 1 }, { key: "", label: "", count: 1 }]);
  });
  it("sub-categories of the given families", () => {
    const cs = [shop({ subcategory: "Sport" }), shop({ subcategory: "sport " }), claim({ category: "other", subcategory: "Pets" }), claim({ subcategory: "" })];
    expect(subcategoryChoices(cs, ["shopping"]).map((c) => c.key)).toEqual(["sport"]);
    expect(subcategoryChoices(cs, ["shopping", "other"]).map((c) => c.key)).toEqual(["pets", "sport"]);
  });
});

describe("period presets", () => {
  it("this and last month, this and last year, all", () => {
    expect(periodRange("this_month", "2026-11-28")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodRange("last_month", "2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(periodRange("last_month", "2026-03-31")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(periodRange("last_month", "2024-03-10")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(periodRange("this_year", "2026-11-28")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(periodRange("last_year", "2026-11-28")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(periodRange("all", "2026-11-28")).toEqual({ from: "", to: "" });
  });
});

describe("store and sub-category when saving an expense", () => {
  const input = (p: Partial<A.ClaimInput>): A.ClaimInput => ({
    date: TODAY, label: "Item", category: "item_return", store: "Zara", practitioner: "", subcategory: "Clothes", beneficiary: "", project: "", amount: 3000, ref: "", notes: "", returnBy: "", returnedDate: "",
    tracking: "", refundMode: "original_payment", needsRequest: false, claimBy: "", sentDate: "", items: A.defaultItems("item_return", TODAY, 3000), ...p,
  });
  it("shopping needs a store", () => {
    expect(() => A.createClaim(input({ store: "  " }), NOW)).toThrow("Store");
    const c = A.createClaim(input({ store: "  Zara " }), NOW);
    expect([c.store, c.subcategory]).toEqual(["Zara", "Clothes"]);
  });
  it("health keeps neither store nor sub-category; other keeps only the sub-category", () => {
    const h = A.createClaim(input({ category: "gp", store: "Zara", subcategory: "x", items: A.defaultItems("gp", TODAY, 3000) }), NOW);
    expect([h.store, h.subcategory]).toEqual(["", ""]);
    const o = A.createClaim(input({ category: "other", store: "Zara", subcategory: " Pets ", items: A.defaultItems("other", TODAY, 3000) }), NOW);
    expect([o.store, o.subcategory]).toEqual(["", "Pets"]);
  });
  it("an old shopping expense without a store must get one when edited", () => {
    const old = shop({ store: "" });
    expect(() => A.editClaim(old, input({ store: "" }), NOW)).toThrow("Store");
    expect(A.editClaim(old, input({ store: "Zara" }), NOW).store).toBe("Zara");
  });
});

describe("practitioners", () => {
  const care = (id: string, date: string, practitioner: string, amount = 3000, category: Category = "gp", extra: Partial<Claim> = {}) =>
    claim({ id, date, practitioner, category, amount, items: [item({ expected: amount, received: amount })], ...extra });
  const cs = [
    care("m1", "2026-01-10", "Dr Martin", 3000, "gp", { mod: 1 }),
    care("m2", "2026-03-10", "dr martin ", 3200, "gp", { mod: 2 }),
    care("m3", "2026-05-10", "DR MARTIN", 3000, "specialist", { mod: 3 }), // the most recent spelling is the one shown
    care("l1", "2026-02-10", "Dr Léger", 6000, "specialist"),
    care("n1", "2026-04-10", "", 2000, "pharmacy"),
    care("x1", "2026-06-10", "Dr Gone", 9000, "gp", { cancelled: true }),
    shop({ id: "s1", store: "Zara" }),
  ];

  it("choices: one per practitioner (most recent spelling), 'none' last, health and not cancelled only", () => {
    expect(practitionerChoices(cs)).toEqual([
      { key: "dr leger", label: "Dr Léger", count: 1 },
      { key: "dr martin", label: "DR MARTIN", count: 3 },
      { key: "", label: "", count: 1 },
    ]);
  });
  it("filter: by practitioner whatever the spelling, and 'none'; ignored outside health", () => {
    const f = (p: string, group: ReportFilter["group"] = "health") => reportClaims(cs, { ...ALL_FILTER, group, practitioner: p }).map((c) => c.id).sort();
    expect(f("dr martin")).toEqual(["m1", "m2", "m3"]);
    expect(f("dr leger")).toEqual(["l1"]);
    expect(f("")).toEqual(["n1"]);
    expect(f("dr martin", "all")).toHaveLength(6); // only applies when the family is health
  });
  it("health has two breakdowns, by type of care and by practitioner, each adding up to the total", () => {
    const r = buildReport(cs, { ...ALL_FILTER, group: "health" }, TODAY);
    expect(r.breakdowns.map((b) => b.dimension)).toEqual(["category", "practitioner", "beneficiary"]);
    const byPractitioner = r.breakdowns[1]!.rows;
    expect(byPractitioner.map((b) => [b.key, b.count, b.advanced])).toEqual([["dr martin", 3, 9200], ["dr leger", 1, 6000], ["", 1, 2000]]);
    for (const b of r.breakdowns) expect(b.rows.reduce((s, x) => s + x.advanced, 0)).toBe(r.totals.advanced);
    expect(r.dimension).toBe("category"); // the first one stays the main one
  });
  it("shopping: by store and by sub-category; other: by sub-category; all: by family", () => {
    expect(buildReport(claims, { ...ALL_FILTER, group: "shopping" }, TODAY).breakdowns.map((b) => b.dimension)).toEqual(["store", "subcategory", "beneficiary"]);
    expect(buildReport(claims, { ...ALL_FILTER, group: "other" }, TODAY).breakdowns.map((b) => b.dimension)).toEqual(["subcategory", "beneficiary"]);
    expect(buildReport(claims, ALL_FILTER, TODAY).breakdowns.map((b) => b.dimension)).toEqual(["group", "beneficiary"]);
  });
  it("an expense keeps its practitioner only when it is a health expense", () => {
    const base = { date: TODAY, label: "Visit", category: "gp" as const, store: "", practitioner: " Dr Martin ", subcategory: "", beneficiary: "", project: "", amount: 3000, ref: "", notes: "", returnBy: "", returnedDate: "", tracking: "", refundMode: "original_payment" as const, needsRequest: false, claimBy: "", sentDate: "", items: A.defaultItems("gp", TODAY, 3000) };
    expect(A.createClaim(base, NOW).practitioner).toBe("Dr Martin");
    expect(A.createClaim({ ...base, category: "other", items: A.defaultItems("other", TODAY, 3000) }, NOW).practitioner).toBe("");
    expect(A.createClaim({ ...base, category: "item_return", store: "Zara", items: A.defaultItems("item_return", TODAY, 3000) }, NOW).practitioner).toBe("");
  });
  it("a copy keeps the practitioner", () => {
    expect(A.copyInput(claim({ practitioner: "Dr Martin" }), TODAY).practitioner).toBe("Dr Martin");
  });
});

describe("monthly series (the chart)", () => {
  const at = (id: string, date: string, amount: number) => claim({ id, date, amount, items: [item({ expected: amount, received: amount })] });
  it("oldest first, months without expenses filled in with zeros", () => {
    const s = monthlySeries([at("a", "2026-03-10", 1000), at("b", "2026-03-20", 500), at("c", "2026-06-02", 700)], TODAY);
    expect(s.months.map((m) => [m.month, m.count, m.advanced])).toEqual([["2026-03", 2, 1500], ["2026-04", 0, 0], ["2026-05", 0, 0], ["2026-06", 1, 700]]);
    expect(s.truncated).toBe(false);
  });
  it("crosses a year end", () => {
    const s = monthlySeries([at("a", "2025-11-30", 100), at("b", "2026-02-01", 100)], TODAY);
    expect(s.months.map((m) => m.month)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });
  it("keeps only the latest months of a long history and says so", () => {
    const s = monthlySeries([at("a", "2020-01-15", 100), at("b", "2026-06-15", 100)], TODAY, 12);
    expect(s.months).toHaveLength(12);
    expect(s.months.at(-1)!.month).toBe("2026-06");
    expect(s.months[0]!.month).toBe("2025-07");
    expect(s.truncated).toBe(true);
  });
  it("the months add up to the report total; nothing gives an empty chart", () => {
    const r = buildReport(claims, ALL_FILTER, TODAY);
    const s = monthlySeries(r.claims, TODAY, 1000);
    expect(s.months.reduce((t, m) => t + m.advanced, 0)).toBe(r.totals.advanced);
    expect(s.months.reduce((t, m) => t + m.outOfPocket, 0)).toBe(r.totals.outOfPocket);
    expect(monthlySeries([], TODAY)).toEqual({ months: [], truncated: false });
  });
});

describe("one spelling for a name written in several ways", () => {
  it("on a tie, a normal-looking spelling beats all capitals and all lower case", () => {
    const spellings = ["DECATHLON", "decathlon", "Decathlon"].map((store, k) => shop({ id: `t${k}`, store, mod: 7 }));
    for (const order of [spellings, [...spellings].reverse(), [spellings[1]!, spellings[2]!, spellings[0]!]]) {
      expect(storeChoices(order)[0]!.label).toBe("Decathlon");
      expect(buildReport(order, { ...ALL_FILTER, group: "shopping" }, TODAY).breakdown[0]!.label).toBe("Decathlon");
    }
  });
  it("the most recently modified one; on a tie the first alphabetically, whatever the order", () => {
    const a = claim({ id: "a", practitioner: "dr martin", mod: 5 });
    const b = claim({ id: "b", practitioner: "Dr Martin", mod: 5 });
    const c = claim({ id: "c", practitioner: "DR MARTIN", mod: 9 });
    for (const order of [[a, b], [b, a]]) {
      expect(practitionerChoices(order)[0]!.label).toBe("Dr Martin");
      expect(buildReport(order, { ...ALL_FILTER, group: "health" }, TODAY).breakdowns[1]!.rows[0]!.label).toBe("Dr Martin");
    }
    expect(practitionerChoices([a, b, c])[0]!.label).toBe("DR MARTIN");
    expect(buildReport([a, b, c], { ...ALL_FILTER, group: "health" }, TODAY).breakdowns[1]!.rows[0]!.label).toBe("DR MARTIN");
  });
});
