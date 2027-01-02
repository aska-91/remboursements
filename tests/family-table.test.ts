import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as A from "../src/domain/actions";
import { budgetStatus, saveBudget } from "../src/domain/budget";
import { emptyDoc, normalizeBudgets, normalizeRecurring, upgradeClaim } from "../src/domain/data";
import { insights } from "../src/domain/insights";
import { liveSummary, quickClaim } from "../src/domain/live";
import { generateDue, saveRecurring } from "../src/domain/recurring";
import { ALL_FILTER, buildReport } from "../src/domain/report";
import { claimStatus } from "../src/domain/status";
import { CATEGORIES, categoriesOf, FAMILIES, GROUPS, groupOf, SHOP_CATEGORY, type FreeGroup, type Group } from "../src/domain/types";
import { buildCsv } from "../src/export/csv";
import { buildReportCsv } from "../src/export/reportCsv";
import { applyLang, strings } from "../src/ui/strings";
import { claim, NOW, TODAY } from "./fixtures";

afterEach(() => applyLang("en", false));
const FREE = GROUPS.filter((g): g is FreeGroup => g !== "health");

/** FAMILIES (types.ts) is the only list of families: these tests fail when a family is missing from what goes with it. */
describe("the table of the families", () => {
  it.each(["en", "fr"] as const)("every family and category has its texts (%s)", (lang) => {
    applyLang(lang, false);
    expect(Object.keys(strings.groups)).toEqual(GROUPS);
    expect(Object.keys(strings.categories)).toEqual(CATEGORIES);
    expect(new Set(Object.values(strings.groups)).size).toBe(GROUPS.length);
    expect(Object.keys(strings.form.subcategoryPlaceholders)).toEqual(FREE);
    expect(Object.keys(strings.form.suggestions)).toEqual(FREE);
    for (const g of FREE) if (g !== "other") expect(strings.form.suggestions[g].length, g).toBeGreaterThanOrEqual(4);
    // As many in each language, so that a suggestion is not forgotten in one.
    const counts = FREE.map((g) => strings.form.suggestions[g].length);
    applyLang("en", false);
    expect(counts).toEqual(FREE.map((g) => strings.form.suggestions[g].length));
  });

  it("every family has a colour of its own, in the light theme and both dark ones, and no colour is left without a family", () => {
    const css = readFileSync("src/ui/styles.css", "utf8");
    const blocks = [":root {", ':root:not([data-theme="light"])', ':root[data-theme="dark"]'].map((s) => css.slice(css.indexOf(s), css.indexOf("}", css.indexOf(s))));
    for (const b of blocks) {
      const colours = [...b.matchAll(/--fam-([\w-]+): (#[0-9a-f]{6})/g)];
      expect(colours.map((m) => m[1])).toEqual(GROUPS);
      expect(new Set(colours.map((m) => m[2])).size).toBe(GROUPS.length);
    }
  });

  it("no other file of the app names the families one by one", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : /\.tsx?$/.test(f.name) ? [join(dir, f.name)] : []));
    const named = files("src").filter((f) => f !== join("src", "domain", "types.ts") && f !== join("src", "demo", "demoData.ts"))
      .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/"(travel|family|groceries|dining|leisure)"/g)].map((m) => `${f}: ${m[1]}`));
    expect(named).toEqual([`${join("src", "ui", "App.tsx")}: groceries`]); // the family the live view opens on
  });

  it("the categories an older app knows are these and no others: the rest asks for a newer version of the files", () => {
    const by = (v: number) => GROUPS.filter((g) => FAMILIES[g].fileVersion === v).flatMap((g) => [...categoriesOf(g)]);
    expect(by(3)).toEqual(["gp", "specialist", "pharmacy", "dental_optical", "lab_tests", "physio", "insurance", "purchase", "item_return", "travel", "family", "groceries", "other"]);
    expect(by(5)).toEqual(["dining", "leisure"]);
  });
});

describe.each(GROUPS.map((g) => [g] as const))("the family %s is taken into account everywhere", (g: Group) => {
  const category = categoriesOf(g)[0]!;
  const spent = claim({ id: "x", category, amount: 4000, date: "2026-06-10", items: [], subcategory: "Thing", beneficiary: "Anna", store: "", mod: 5 });
  const elsewhere = claim({ id: "y", category: g === "other" ? "travel" : "other", amount: 700, date: "2026-06-11", items: [], mod: 5 });
  const all = [spent, elsewhere];

  it("storage, budget, live view, statistics and history", () => {
    expect(upgradeClaim(JSON.parse(JSON.stringify(spent))).category).toBe(category);
    const d = saveBudget({ ...emptyDoc(), claims: all }, { kind: "monthly", scope: g, amount: 5000 }, NOW);
    expect(normalizeBudgets(JSON.parse(JSON.stringify(d.budgets)), NOW)).toEqual(d.budgets);
    expect(budgetStatus(d.budgets![0]!, all, TODAY)).toMatchObject({ spent: 4000, level: "near", count: 1 });
    expect(liveSummary(all, d.budgets!, g, TODAY)).toMatchObject({ paid: 4000, count: 1, budget: { level: "near" } });
    const i = insights(all, "all", 3, TODAY);
    expect(i.byGroup.find((x) => x.group === g)).toMatchObject({ paid: 4000 });
    expect(i.monthly.at(-1)!.byGroup[g]).toBe(4000);
    expect(insights(all, g, 3, TODAY).paid).toBe(4000);
    const r = buildReport(all, { ...ALL_FILTER, group: g }, TODAY);
    expect(r.claims.map((c) => c.id)).toEqual(["x"]);
    expect(r.breakdowns.length).toBeGreaterThanOrEqual(2);
    expect(buildReport(all, ALL_FILTER, TODAY).breakdown.find((x) => x.key === g)).toMatchObject({ advanced: 4000 });
  });

  it("recurring expenses", () => {
    const usual = categoriesOf(g).find((c) => c !== SHOP_CATEGORY)!;
    const d = saveRecurring(emptyDoc(), { label: "Each month", category: usual, subcategory: "", beneficiary: "", project: "", amount: 1000, frequency: "monthly", start: "2026-06-01", end: "" }, TODAY, NOW);
    expect(normalizeRecurring(JSON.parse(JSON.stringify(d.recurring)), NOW)).toEqual(d.recurring);
    const made = generateDue(d, TODAY, NOW).claims;
    expect(made.map((c) => [c.category, c.items.length])).toEqual([[usual, 0]]);
  });

  it.each(["en", "fr"] as const)("both CSV files name it (%s)", (lang) => {
    applyLang(lang, false);
    for (const text of [buildCsv([spent], TODAY), buildReportCsv(buildReport([spent], ALL_FILTER, TODAY), TODAY)]) {
      const row = text.trimEnd().split("\r\n")[1]!.split(";");
      expect(row).toContain(strings.groups[g]);
    }
  });
});

describe.each(["dining", "leisure"] as const)("%s, an everyday family", (group) => {
  it("quick entry: no refund line, a free sub-category, and a campaign kept", () => {
    const c = quickClaim({ group, amount: 250, subcategory: "Café", label: "Coffee", beneficiary: "Anna", date: TODAY }, NOW);
    expect(c).toMatchObject({ category: group, amount: 250, subcategory: "Café", beneficiary: "Anna", items: [], needsRequest: false });
    expect(claimStatus(c, TODAY)).toBe("no_refund");
    expect(groupOf(c.category)).toBe(group);
    const input = { ...A.copyInput(c, TODAY), project: "Rome" };
    expect(A.editClaim(c, input, NOW + 1)).toMatchObject({ category: group, project: "Rome", subcategory: "Café" });
    expect(A.defaultItems(group, TODAY, 250)).toEqual([]);
    expect(A.defaultSource(group)).toBe("other"); // a refund is still possible, with a line added by hand
  });
});
