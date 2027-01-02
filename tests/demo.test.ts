import { afterEach, describe, expect, it } from "vitest";
import { buildDemoDoc } from "../src/demo/demoData";
import { budgetStatuses } from "../src/domain/budget";
import { dueOccurrences } from "../src/domain/recurring";
import { buildAlerts } from "../src/domain/alerts";
import { setLang } from "../src/domain/locale";
import { ALL_FILTER, buildReport, normKey } from "../src/domain/report";
import { claimStatus, itemState } from "../src/domain/status";
import { groupOf } from "../src/domain/types";

const TODAY = "2026-11-29";
afterEach(() => setLang("en"));

describe("demo data", () => {
  const doc = buildDemoDoc(TODAY);

  it("is a valid data set with unique ids and a journal on every expense", () => {
    expect(doc.claims.length).toBeGreaterThanOrEqual(24);
    // Budgets: at least one over its limit and one close to it, whatever the day of the month.
    const levels = budgetStatuses(doc.claims, doc.budgets ?? [], TODAY).map((s) => s.level);
    expect(levels).toContain("over");
    expect(levels).toContain("near");
  });

  it("has groceries both this month and last month, for the live view to compare", async () => {
    const { liveSummary } = await import("../src/domain/live");
    const s = liveSummary(doc.claims, doc.budgets ?? [], "groceries", TODAY);
    expect(s.paid).toBeGreaterThan(0);
    expect(s.previousTotal).toBeGreaterThan(0);
    expect(s.budget).not.toBeNull();
  });

  it("has recurring expenses: already recorded up to today, one paused, one ended, and nothing more to create", () => {
    const rec = doc.recurring ?? [];
    expect(rec.length).toBeGreaterThanOrEqual(4);
    expect(rec.some((r) => r.paused)).toBe(true);
    expect(rec.some((r) => r.end && r.end < TODAY)).toBe(true);
    const made = doc.claims.filter((c) => c.id.startsWith("rec:"));
    expect(made.length).toBeGreaterThanOrEqual(5);
    expect(dueOccurrences(doc, TODAY)).toEqual([]);
    expect(made.every((c) => c.log.length >= 2)).toBe(true);
    expect(new Set(doc.claims.map((c) => c.id)).size).toBe(doc.claims.length);
    for (const c of doc.claims) {
      expect(c.label).toBeTruthy();
      expect(c.log.length).toBeGreaterThan(0);
      // Only the trip booked ahead is dated in the future (to show the budget counting it and the live view not yet).
      expect(c.date <= TODAY || c.category === "travel").toBe(true);
    }
  });

  it("has both new families everywhere: live view, trip, history, a budget passed and one nearly reached, whatever the day", async () => {
    const { liveSummary } = await import("../src/domain/live");
    for (const day of [TODAY, "2028-02-29", "2027-01-01", "2027-03-01", "2026-12-31", "2027-06-15"]) {
      const d = buildDemoDoc(day);
      const level = (scope: string) => budgetStatuses(d.claims, d.budgets!, day).find((s) => s.budget.scope === scope)?.level;
      expect([level("dining"), level("leisure")], day).toEqual(["over", "near"]);
      for (const scope of ["dining", "leisure"] as const) {
        const s = liveSummary(d.claims, d.budgets!, scope, day);
        expect(s.count, day).toBeGreaterThanOrEqual(2);
        expect(s.previousTotal, day).toBeGreaterThan(0);
      }
      const mine = d.claims.filter((c) => c.category === "dining" || c.category === "leisure");
      expect(mine.every((c) => c.items.length === 0 && c.subcategory && c.beneficiary)).toBe(true);
      expect(new Set(mine.map((c) => c.project))).toEqual(new Set(["", "Summer holidays"]));
    }
    const rows = (group: "dining" | "leisure") => buildReport(doc.claims, { ...ALL_FILTER, group }, TODAY);
    expect(rows("dining").claims.length).toBeGreaterThan(80);
    expect(rows("dining").breakdown.length).toBe(6);
    expect(new Set(rows("dining").claims.map((c) => c.beneficiary))).toEqual(new Set(["Me", "Couple", "Children", "Whole family"]));
    expect(rows("leisure").breakdown.length).toBeGreaterThanOrEqual(5);
    expect(doc.recurring!.some((r) => r.category === "leisure")).toBe(true);
    expect(doc.claims.length).toBeGreaterThan(400);
    expect(doc.claims.length).toBeLessThan(520);
  });

  it("covers every expense status", () => {
    const statuses = new Set(doc.claims.map((c) => claimStatus(c, TODAY)));
    for (const s of ["pending", "partial", "received", "late", "gap", "to_return", "to_send", "refused", "cancelled", "no_refund"]) expect(statuses.has(s as never), s).toBe(true);
  });

  it("covers every line state", () => {
    const states = new Set(doc.claims.flatMap((c) => c.items.map((i) => itemState(c, i, TODAY))));
    for (const s of ["pending", "late", "gap", "written_off", "received", "refused"]) expect(states.has(s as never), s).toBe(true);
  });

  it("covers every kind of to-do alert", () => {
    const kinds = new Set(buildAlerts(doc.claims, TODAY).map((a) => a.kind));
    for (const k of ["return_overdue", "return_soon", "request_overdue", "request_soon", "item_late", "item_gap"]) expect(kinds.has(k as never), k).toBe(true);
  });

  it("covers the eight families, archives, two years, and one store written three ways", () => {
    expect(new Set(doc.claims.map((c) => groupOf(c.category)))).toEqual(new Set(["health", "shopping", "travel", "family", "groceries", "dining", "leisure", "other"]));
    expect(doc.claims.some((c) => c.archived)).toBe(true);
    expect(new Set(doc.claims.map((c) => c.date.slice(0, 4))).size).toBeGreaterThanOrEqual(2);
    const decathlon = doc.claims.filter((c) => normKey(c.store) === "decathlon");
    expect(decathlon.length).toBeGreaterThanOrEqual(3);
    expect(new Set(decathlon.map((c) => c.store)).size).toBe(3);
    expect(doc.claims.some((c) => c.category === "item_return" && c.refundMode === "store_credit")).toBe(true);
    expect(doc.claims.some((c) => c.subcategory)).toBe(true);
  });

  it("has practitioners on health expenses (one written two ways), none on the others", () => {
    const health = doc.claims.filter((c) => groupOf(c.category) === "health");
    expect(health.filter((c) => c.practitioner).length).toBeGreaterThanOrEqual(8);
    expect(health.some((c) => !c.practitioner)).toBe(true); // pharmacy: no practitioner
    expect(doc.claims.filter((c) => groupOf(c.category) !== "health").every((c) => c.practitioner === "")).toBe(true);
    const martin = doc.claims.filter((c) => normKey(c.practitioner) === "dr martin");
    expect(martin.length).toBeGreaterThanOrEqual(3);
    expect(new Set(martin.map((c) => c.practitioner)).size).toBe(2);
    const byDoctor = buildReport(doc.claims, { ...ALL_FILTER, group: "health" }, TODAY).breakdowns[1]!;
    expect(byDoctor.dimension).toBe("practitioner");
    expect(byDoctor.rows.length).toBeGreaterThanOrEqual(5);
  });

  it("gives a meaningful history: several stores and types, and totals that add up", () => {
    const shopping = buildReport(doc.claims, { ...ALL_FILTER, group: "shopping" }, TODAY);
    expect(shopping.breakdown.length).toBeGreaterThanOrEqual(4);
    const all = buildReport(doc.claims, ALL_FILTER, TODAY);
    expect(all.months.reduce((s, m) => s + m.advanced, 0)).toBe(all.totals.advanced);
    expect(all.totals.received).toBeGreaterThan(0);
    expect(all.totals.remaining).toBeGreaterThan(0);
    expect(all.totals.outOfPocket).toBeGreaterThan(0);
  });

  it("never returns an item after its return deadline, and writes amounts the way of the language", () => {
    for (const c of doc.claims) if (c.returnBy && c.returnedDate) expect(c.returnedDate <= c.returnBy, c.label).toBe(true);
    const chase = (d: typeof doc) => d.claims.flatMap((c) => c.log.map((l) => l.text)).find((t) => /missing|solde/.test(t));
    expect(chase(doc)).toContain("Asked for the missing €90.00");
    setLang("fr");
    expect(chase(buildDemoDoc(TODAY))).toContain("Demande du solde de 90,00 €");
  });

  it("works whatever the day, including 29 February and 1 January", () => {
    for (const day of ["2028-02-29", "2027-01-01", "2026-12-31", "2027-03-01"]) {
      const d = buildDemoDoc(day);
      expect(d.claims.length).toBeGreaterThanOrEqual(24);
      expect(d.claims.every((c) => (c.date <= day || c.category === "travel") && c.log.every((l) => l.t <= Date.UTC(2100, 0, 1)))).toBe(true);
      expect(d.claims.filter((c) => c.date > day)).toHaveLength(2);
      const statuses = new Set(d.claims.map((c) => claimStatus(c, day)));
      expect(statuses.size).toBeGreaterThanOrEqual(9);
    }
  });

  it("is written in French when the language is French", () => {
    setLang("fr");
    const fr = buildDemoDoc(TODAY);
    expect(fr.claims.map((c) => c.label)).toContain("Lunettes");
    expect(fr.claims.flatMap((c) => c.log.map((l) => l.text)).some((t) => t.startsWith("Dépense créée"))).toBe(true);
  });

  it("is the same data set for the same day, except for generated ids", () => {
    const strip = (d: typeof doc) => d.claims.map(({ id: _i, items, docs, attachments, ...rest }) => ({
      ...rest, items: items.map(({ id: _x, ...it }) => it),
      docs: docs?.map(({ id: _d, ...x }) => x), attachments: attachments?.map(({ id: _f, docId, ...x }) => ({ ...x, under: docs?.find((y) => y.id === docId)?.label })),
    }));
    expect(strip(buildDemoDoc(TODAY))).toEqual(strip(doc));
  });
});
