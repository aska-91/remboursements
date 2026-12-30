import { describe, expect, it } from "vitest";
import { insights, weekdayIndex } from "../src/domain/insights";
import { claim, item, shop, TODAY } from "./fixtures";

// TODAY = 2026-06-15, a Monday.
const g = (date: string, amount: number, p: Parameters<typeof claim>[0] = {}) => claim({ category: "groceries", date, amount, items: [], subcategory: "Food", ...p });

describe("period and scope", () => {
  const claims = [g("2026-06-02", 1000), g("2026-05-20", 2000), g("2026-02-01", 5000), g("2026-06-20", 9000), g("2026-06-03", 700, { cancelled: true }), claim({ category: "family", date: "2026-06-04", amount: 300, items: [] })];
  it("counts the last N months up to today: no cancelled expense, nothing dated ahead", () => {
    const i = insights(claims, "all", 3, TODAY);
    expect(i.from).toBe("2026-04-01");
    expect(i.paid).toBe(1000 + 2000 + 300);
    expect(i.count).toBe(3);
    expect(insights(claims, "groceries", 3, TODAY).paid).toBe(3000);
    expect(insights(claims, "all", 6, TODAY).paid).toBe(8300); // February is in, the 20th of June is not
  });
  it("has one bar per month, empty months included, split by family, with a rolling mean", () => {
    const i = insights(claims, "all", 4, TODAY);
    expect(i.monthly.map((m) => m.month)).toEqual(["2026-03", "2026-04", "2026-05", "2026-06"]);
    expect(i.monthly.map((m) => m.total)).toEqual([0, 0, 2000, 1300]);
    expect(i.monthly[3]!.byGroup).toMatchObject({ groceries: 1000, family: 300, health: 0 });
    expect(i.monthly[3]!.average).toBe(Math.round((0 + 2000 + 1300) / 3));
    expect(i.monthly[0]!.average).toBeGreaterThanOrEqual(0);
  });
  it("ranks the families by what was paid", () => {
    const i = insights(claims, "all", 3, TODAY);
    expect(i.byGroup.map((x) => [x.group, x.paid])).toEqual([["groceries", 3000], ["family", 300]]);
  });
  it("gives zeros, not NaN, when there is nothing", () => {
    const i = insights([], "all", 6, TODAY);
    expect(i).toMatchObject({ count: 0, paid: 0, averagePerMonth: 0, averageExpense: 0, pace: null, sources: [] });
    expect(i.heat.max).toBe(0);
  });
});

describe("pace of the current month", () => {
  it("projects the month's end and compares with the same days of the earlier months", () => {
    const claims = [g("2026-06-05", 3000), g("2026-06-14", 3000), g("2026-05-10", 2000), g("2026-05-25", 8000), g("2026-04-03", 4000)];
    const p = insights(claims, "groceries", 3, TODAY).pace!;
    expect(p).toMatchObject({ paid: 6000, day: 15, days: 30, projected: 10000 }); // 6000 so far + (7000 usual - 3000 usual by the 15th)
    expect(p.usual).toBe(7000); // (May 10000 + April 4000 + a month with nothing, over 2 earlier months) -> 14000 / 2
    // by the 15th: May 2000, April 4000 -> mean of those two months = 3000; 6000 against 3000 = +100 %
    expect(p.change).toBe(100);
  });
  it("does not count the months before the first expense as zero months (audit)", () => {
    const p = insights([g("2026-05-10", 60000), g("2026-06-10", 60000)], "groceries", 12, TODAY);
    expect(p.averagePerMonth).toBe(60000); // two months of history, not twelve
    expect(p.pace!.change).toBe(0);
    expect(insights([g("2026-06-10", 500)], "groceries", 12, TODAY).pace).toBeNull(); // no earlier month to compare with
  });
  it("does not project a whole month from the first days (audit)", () => {
    const rent = [g("2026-04-01", 80000), g("2026-05-01", 80000), g("2026-06-01", 80000)];
    const p = insights(rent, "groceries", 3, "2026-06-01").pace!;
    expect(p.projected).toBe(80000);
    expect(p.change).toBe(0);
  });
  it("has no percentage when the earlier months had nothing by that day", () => {
    expect(insights([g("2026-06-05", 100), g("2026-05-25", 500)], "groceries", 3, TODAY).pace!.change).toBeNull();
  });
});

describe("weekdays and the heat map", () => {
  it("knows which day of the week a date is (Monday = 0)", () => {
    expect(weekdayIndex("2026-06-15")).toBe(0);
    expect(weekdayIndex("2026-06-21")).toBe(6);
  });
  it("profiles the week", () => {
    const i = insights([g("2026-06-15", 100), g("2026-06-08", 300), g("2026-06-13", 50)], "all", 3, TODAY);
    expect(i.weekday[0]).toEqual({ paid: 400, count: 2 });
    expect(i.weekday[5]).toEqual({ paid: 50, count: 1 });
  });
  it("covers 26 weeks Monday first, stops at today and scales the levels on the busiest day", () => {
    const i = insights([g("2026-06-15", 1000), g("2026-06-12", 600), g("2026-06-10", 300), g("2026-06-09", 100)], "all", 3, TODAY);
    expect(i.heat.weeks).toHaveLength(26);
    expect(i.heat.weeks[0]![0]!.date).toBe(i.heat.from);
    expect(i.heat.from).toBe("2025-12-22");
    const last = i.heat.weeks[25]!;
    expect(last).toHaveLength(1); // only Monday 15 June exists yet
    expect(last[0]).toMatchObject({ date: "2026-06-15", paid: 1000, level: 4 });
    const flat = i.heat.weeks.flat();
    expect(flat.find((d) => d.date === "2026-06-12")!.level).toBe(3);
    expect(flat.find((d) => d.date === "2026-06-10")!.level).toBe(2);
    expect(flat.find((d) => d.date === "2026-06-09")!.level).toBe(1);
    expect(flat.find((d) => d.date === "2026-06-11")!.level).toBe(0);
  });
});

describe("rankings", () => {
  it("groups names without case or accents, shows the usual spelling, skips unnamed ones and ranks by amount", () => {
    const claims = [
      shop({ date: "2026-06-01", amount: 3000, store: "Decathlon" }), shop({ date: "2026-06-02", amount: 2000, store: "decathlon" }),
      shop({ date: "2026-06-03", amount: 9000, store: "Zara" }), shop({ date: "2026-06-04", amount: 500, store: "" }),
      g("2026-06-05", 100, { subcategory: "Hygiène" }), g("2026-06-06", 200, { subcategory: "hygiene" }), g("2026-06-07", 50, { subcategory: "" }),
    ];
    const t = insights(claims, "all", 3, TODAY).top;
    expect(t.store.map((x) => [x.label, x.paid, x.count])).toEqual([["Zara", 9000, 1], ["Decathlon", 5000, 2]]);
    expect(t.subcategory.map((x) => [x.paid, x.count])).toEqual([[300, 2]]);
  });
});

describe("refunds", () => {
  it("measures how much came back, how fast and how often late, per source", () => {
    const claims = [
      claim({ date: "2026-05-01", items: [item({ source: "mutuelle", expected: 1000, due: "2026-05-10", received: 1000, receivedDate: "2026-05-06" })] }),
      claim({ date: "2026-05-02", items: [item({ source: "mutuelle", expected: 1000, due: "2026-05-10", received: 600, receivedDate: "2026-05-22" })] }),
      claim({ date: "2026-05-03", items: [item({ source: "mutuelle", expected: 1000, due: "2026-07-01" })] }),
      shop({ date: "2026-05-01", returnedDate: "2026-05-05", items: [item({ source: "retailer", expected: 3000, due: "2026-05-19", received: 3000, receivedDate: "2026-05-12" })] }),
      claim({ date: "2026-05-04", items: [item({ source: "social_security", expected: 500, refused: true })] }),
    ];
    const s = Object.fromEntries(insights(claims, "all", 3, TODAY).sources.map((x) => [x.source, x]));
    expect(s.mutuelle).toMatchObject({ lines: 3, expected: 3000, received: 1600, paidLines: 2, medianDays: 13, averageDays: 13, late: 1 });
    expect(s.mutuelle!.rate).toBeCloseTo(1600 / 3000);
    expect(s.retailer).toMatchObject({ medianDays: 7, late: 0 }); // counted from the return, not the purchase
    expect(s.social_security).toMatchObject({ refused: 500, received: 0, medianDays: null });
    expect(s.grant).toBeUndefined();
  });
});

describe("refund timing (audit)", () => {
  it("does not start the clock at a sending date later than the payment, and counts a paid line without an expected amount", () => {
    const c = claim({ id: "h", category: "gp", date: "2026-05-01", sentDate: "2026-05-20", items: [item({ source: "social_security", expected: 0, received: 900, receivedDate: "2026-05-08" })] });
    const s = insights([c], "all", 3, TODAY).sources[0]!;
    expect(s.medianDays).toBe(7);
    expect(s.expected).toBe(900);
    expect(s.rate).toBe(1);
  });
});
