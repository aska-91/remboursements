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
  ["an archived expense counts like any other", [claim({ amount: 5000, archived: true, date: "2026-06-02", items: [item({ expected: 4000, received: 4000 })] })], 1000, 0],
  ["a gap accepted as out-of-pocket", [claim({ amount: 5000, date: "2026-06-02", items: [item({ expected: 4000, received: 3000, writeOff: true })] })], 2000, 0],
  ["a refused line", [claim({ amount: 5000, date: "2026-06-02", items: [item({ expected: 4000, refused: true }), item({ expected: 700, received: 700 })] })], 4300, 0],
  ["a line without an expected amount", [claim({ amount: 5000, date: "2026-06-02", items: [item({ expected: 0, due: "2026-06-05" })] })], 5000, 0],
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

it("each year keeps its own expenses, whatever the year of the refund", () => {
  const today = "2027-01-02";
  const old = claim({ date: "2026-12-31", amount: 3000, items: [item({ expected: 2000, received: 2000, receivedDate: "2027-01-02", due: "2027-01-07" })] });
  const now = claim({ date: "2027-01-01", amount: 700, items: [] });
  const next = claim({ date: "2027-01-20", amount: 400, items: [] });
  const all = [old, now, next];
  expect(yearlyTotals(all, today).map((y) => [y.year, y.outOfPocket])).toEqual([["2027", 1100], ["2026", 1000]]);
  expect(summary(all, today)).toMatchObject({ outOfPocket: 2100, upcoming: 400 });
  expect(buildReport(all, { ...ALL_FILTER, from: "2026-01-01", to: "2026-12-31" }, today).totals.outOfPocket).toBe(1000);
  expect(monthlySeries(all, today).months.map((m) => [m.month, m.outOfPocket])).toEqual([["2026-12", 1000], ["2027-01", 1100]]);
  expect(liveSummary(all, [], "all", today)).toMatchObject({ outOfPocket: 700, upcoming: 400 });
  expect(budgetStatus({ id: "b", kind: "monthly", scope: "all", amount: 50000, mod: 1 }, all, today)).toMatchObject({ spent: 1100, upcoming: 400 });
});
