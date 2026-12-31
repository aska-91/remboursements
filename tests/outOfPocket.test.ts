import { describe, expect, it } from "vitest";
import { budgetStatus } from "../src/domain/budget";
import { insights } from "../src/domain/insights";
import { liveSummary } from "../src/domain/live";
import { ALL_FILTER, buildReport, monthlySeries } from "../src/domain/report";
import { outOfPocket } from "../src/domain/status";
import { summary, yearlyTotals } from "../src/domain/totals";
import type { Claim } from "../src/domain/types";
import { buildReportCsv } from "../src/export/reportCsv";
import { claim, item, TODAY } from "./fixtures";

/** Every place that shows an out-of-pocket total: what it counts, and what it says is upcoming. */
const inCsv = (claims: Claim[]) => {
  const [head, ...rows] = buildReportCsv(buildReport(claims, ALL_FILTER, TODAY), TODAY).replace("\ufeff", "").trim().split("\r\n").map((l) => l.split(";"));
  const col = head!.indexOf("Out-of-pocket");
  return rows.reduce((s, r) => s + Math.round(Number(r[col]!.replace(",", ".")) * 100), 0);
};
const sum = (rows: { outOfPocket: number }[]) => rows.reduce((s, r) => s + r.outOfPocket, 0);
const WHOLE: [string, (c: Claim[]) => number][] = [
  ["summary tile", (c) => summary(c, TODAY).outOfPocket],
  ["totals by year", (c) => sum(yearlyTotals(c, TODAY))],
  ["history totals", (c) => buildReport(c, ALL_FILTER, TODAY).totals.outOfPocket],
  ["history breakdown", (c) => sum(buildReport(c, ALL_FILTER, TODAY).breakdown)],
  ["month-by-month chart", (c) => sum(monthlySeries(c, TODAY).months)],
  ["history CSV", inCsv],
  ["monthly budget", (c) => budgetStatus({ id: "b", kind: "monthly", scope: "all", amount: 50000, mod: 1 }, c, TODAY).spent],
];
const SO_FAR: [string, (c: Claim[]) => { outOfPocket: number; upcoming: number }][] = [
  ["live view", (c) => liveSummary(c, [], "all", TODAY)],
  ["insights", (c) => insights(c, "all", 3, TODAY)],
];

const overpaid = claim({ id: "over", date: "2026-06-05", amount: 3000, items: [item({ expected: 3000, received: 5000, receivedDate: "2026-06-10" })] });
const later = claim({ id: "later", category: "groceries", date: "2026-06-25", amount: 10000, items: [] });
const care = claim({ id: "care", date: "2026-06-03", amount: 6000, items: [item({ expected: 4000, received: 1500 })] }); // 25 € still expected, 20 € for good
const cancelled = claim({ id: "no", date: "2026-06-03", amount: 9900, items: [], cancelled: true });

const CASES: [string, Claim[], number, number][] = [
  ["30 € refunded 50 €, and 100 € dated later this month", [overpaid, later], 10000, 10000],
  ["a refund partly received", [care], 2000, 0],
  ["a cancelled expense", [cancelled], 0, 0],
  ["all together", [overpaid, later, care, cancelled], 12000, 10000],
];

describe.each(CASES)("out-of-pocket is the same everywhere: %s", (_, claims, total, upcoming) => {
  it.each(WHOLE)("%s", (_name, f) => expect(f(claims)).toBe(total));
  it.each(SO_FAR)("%s: what is upcoming is left out, and said", (_name, f) => {
    const r = f(claims);
    expect([r.outOfPocket, r.upcoming]).toEqual([total - upcoming, upcoming]);
  });
  it("the totals say how much of them is upcoming", () => {
    expect(summary(claims, TODAY).upcoming).toBe(upcoming);
    expect(buildReport(claims, ALL_FILTER, TODAY).totals.upcoming).toBe(upcoming);
  });
});

it("one expense never costs less than nothing", () => {
  expect(outOfPocket(overpaid, TODAY)).toBe(0);
});
