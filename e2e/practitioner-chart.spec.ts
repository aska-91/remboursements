import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, saved, start, test } from "./fixtures";
import { historyData } from "./historyData";

const panel = (page: Page) => page.locator(".filters-panel");
const tiles = (page: Page) => page.locator(".history-tiles .v");
/** The practitioner filter (its accessible name also contains its options, so it is found by its label). */
const practitionerSelect = (page: Page) => panel(page).locator("label.f", { hasText: /^Practitioner/ }).locator("select");
const openHistory = async (page: Page) => {
  await page.getByRole("button", { name: /^(History|Historique)$/ }).click();
  await page.locator("#history-title").waitFor();
};
const period = async (page: Page, from: string, to: string) => {
  await panel(page).getByLabel("Period").selectOption("custom");
  await panel(page).getByLabel("From", { exact: true }).fill(from);
  await panel(page).getByLabel("To", { exact: true }).fill(to);
};

test.describe("practitioner", () => {
  test("the form asks for it for health only; it is shown on the card, suggested, copied and prefilled", async ({ page }) => {
    await start(page, { data: historyData });
    await page.locator("button.chip", { hasText: "All" }).click();
    await page.getByRole("button", { name: "+ New expense" }).click();
    const f = page.getByRole("dialog");
    await expect(f.getByLabel("Practitioner (optional)")).toBeVisible();
    // Suggestions: one per practitioner, however it was written ("Dr Martin" and "dr martin" are one).
    const suggestions = await f.locator("#practitioner-suggestions option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(suggestions.map((s) => s.toLowerCase()).sort()).toEqual(["dr leroy", "dr martin", "dr petit"]);
    await f.getByLabel("Type of care").selectOption("specialist");
    await f.getByLabel("Practitioner (optional)").fill("Dr Roux");
    await f.getByLabel("Description (who, what)").fill("Dermatology follow-up");
    await f.getByLabel("Amount paid (€)").fill("60");
    // Not for purchases or other.
    await f.getByLabel("Family").selectOption("shopping");
    await expect(f.getByLabel("Practitioner (optional)")).toHaveCount(0);
    await f.getByLabel("Family").selectOption("other");
    await expect(f.getByLabel("Practitioner (optional)")).toHaveCount(0);
    await f.getByLabel("Family").selectOption("health");
    await f.getByLabel("Type of care").selectOption("specialist");
    await f.getByLabel("Practitioner (optional)").fill("Dr Roux");
    await f.getByLabel("Description (who, what)").fill("Dermatology follow-up");
    await f.getByLabel("Amount paid (€)").fill("60");
    await f.getByRole("button", { name: "Save" }).click();
    const card = page.locator("article", { hasText: "Dermatology follow-up" });
    await expect(card.locator(".meta").first()).toContainText("Specialist · Dr Roux");
    // Duplicate keeps it.
    await card.getByRole("button", { name: "Duplicate" }).click();
    await expect(page.getByRole("dialog").getByLabel("Practitioner (optional)")).toHaveValue("Dr Roux");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    // Prefill from a known description fills it in too.
    await page.getByRole("button", { name: "+ New expense" }).click();
    const g = page.getByRole("dialog");
    await g.getByLabel("Description (who, what)").fill("Dr Petit, cardiologist");
    await g.getByLabel("Description (who, what)").press("Tab");
    await expect(g.getByLabel("Practitioner (optional)")).toHaveValue("Dr Petit");
  });

  test("history by practitioner: filter, breakdown, timeline, print title", async ({ page }) => {
    await start(page, { data: historyData });
    await openHistory(page);
    await panel(page).getByLabel("Family").selectOption("health");
    await period(page, "2026-01-01", "2026-12-31");
    // The options: one per practitioner ("Dr Martin" and "dr martin" together), and "No practitioner" is not offered when everyone has one.
    const options = (await practitionerSelect(page).locator("option").allInnerTexts()).map((t) => t.trim());
    expect(options).toEqual(["All practitioners", "Dr Leroy", "Dr Martin", "Dr Petit"]);
    // Two breakdowns for health: by type of care, and by practitioner.
    await expect(page.locator(".breakdown")).toHaveCount(2);
    await expect(page.locator(".breakdown").nth(1).locator("h3")).toHaveText("By practitioner");
    const names = (await page.locator(".breakdown").nth(1).locator("tbody tr th").allInnerTexts()).map((t) => t.trim());
    expect(names).toEqual(["Dr Petit", "Dr Martin", "Dr Leroy", "Total"]); // by amount paid: 80, 72.60, 60
    // Filtering by one practitioner: Dr Martin = 30 + 42.60 paid.
    await practitionerSelect(page).selectOption("dr martin");
    await expect(tiles(page).first()).toHaveText("€72.60");
    await expect(page.locator(".tl-item")).toHaveCount(2);
    await expect(page.locator(".tl-item .meta").first()).toContainText("· ");
    // Changing the family resets it.
    await panel(page).getByLabel("Family").selectOption("all");
    await panel(page).getByLabel("Family").selectOption("health");
    await expect(practitionerSelect(page)).toHaveValue("all");
  });

  test("the page title while printing does not name the practitioner (it ends up in the print queue and the history)", async ({ page }) => {
    await start(page, { data: historyData });
    await openHistory(page);
    await panel(page).getByLabel("Family").selectOption("health");
    await practitionerSelect(page).selectOption("dr leroy");
    await page.evaluate(() => {
      (window as unknown as { printedTitle: string }).printedTitle = "";
      window.print = () => { (window as unknown as { printedTitle: string }).printedTitle = document.title; };
    });
    await panel(page).getByRole("button", { name: "Print / Save as PDF" }).click();
    expect(await page.evaluate(() => (window as unknown as { printedTitle: string }).printedTitle)).toMatch(/^My expenses · History · \d{4}-\d\d-\d\d$/);
  });

  test("both CSV exports have a Practitioner column", async ({ page }, info) => {
    await start(page, { data: historyData });
    await page.locator("summary", { hasText: "Backup" }).click();
    const [full] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export to CSV (spreadsheet)" }).click()]);
    const rows = (await readFile(await full.path(), "utf8")).replace(/^﻿/, "").trimEnd().split("\r\n");
    const header = rows[0]!.split(";");
    const col = header.indexOf("Practitioner");
    expect(col).toBeGreaterThan(0);
    expect(rows.find((r) => r.includes("Dr Petit, cardiologist"))!.split(";")[col]).toBe("Dr Petit");
    await openHistory(page);
    await panel(page).getByLabel("Family").selectOption("health");
    const [rep] = await Promise.all([page.waitForEvent("download"), panel(page).getByRole("button", { name: "Export to CSV" }).click()]);
    const repRows = (await readFile(await rep.path(), "utf8")).replace(/^﻿/, "").trimEnd().split("\r\n");
    const repCol = repRows[0]!.split(";").indexOf("Practitioner");
    expect(repCol).toBe(4);
    expect(repRows.slice(1).map((r) => r.split(";")[repCol]).sort()).toEqual(["Dr Leroy", "Dr Martin", "Dr Petit", "dr martin"].sort());
    void info;
  });
});

test.describe("month-by-month chart", () => {
  const chart = (page: Page) => page.locator(".chart-panel");

  test("one bar per month with gaps filled, oldest first whatever the list order, and the same figures as the timeline", async ({ page }) => {
    await start(page, { data: historyData });
    await openHistory(page);
    await panel(page).getByLabel("Family").selectOption("shopping");
    await period(page, "2025-12-01", "2026-08-31");
    await expect(chart(page)).toBeVisible();
    await expect(page.locator("svg.chart")).toHaveAttribute("role", "img");
    // 9 months (Dec 2025 → Aug 2026), including the ones with no expense.
    const months = await chart(page).locator(".sr-only table tbody tr th").allInnerTexts();
    expect(months).toEqual(["December 2025", "January 2026", "February 2026", "March 2026", "April 2026", "May 2026", "June 2026", "July 2026", "August 2026"]);
    // The list can be oldest or newest first: the chart always reads oldest to newest.
    await panel(page).getByLabel("Order").selectOption("asc");
    expect(await chart(page).locator(".sr-only table tbody tr th").allInnerTexts()).toEqual(months);
    // Each month's paid amount is the one of its heading in the timeline.
    for (const row of await chart(page).locator(".sr-only table tbody tr").all()) {
      const month = (await row.locator("th").innerText()).trim();
      const paid = (await row.locator("td").first().innerText()).trim();
      if (paid === "€0.00") continue;
      await expect(page.locator(".month-head", { hasText: month })).toContainText(`paid ${paid}`);
    }
    // A bar is split into the parts that add up to what was paid: out-of-pocket, still to receive, refunded.
    await expect(chart(page).locator("svg.chart rect[class^=bar-]").first()).toBeVisible();
    expect(await chart(page).locator("svg.chart title").first().textContent()).toMatch(/Paid .* · Out-of-pocket .* · Still to receive .* · Refunded /);
    await expect(chart(page).locator(".legend li")).toHaveText(["Out-of-pocket", "Still to receive", "Refunded"]);
  });

  test("no chart for a single month; it follows the filters", async ({ page }) => {
    await start(page, { data: historyData });
    await openHistory(page);
    await period(page, "2026-03-01", "2026-03-31");
    await expect(chart(page)).toHaveCount(0);
    await period(page, "2026-01-01", "2026-04-30");
    await panel(page).getByLabel("Family").selectOption("health");
    await expect(chart(page)).toBeVisible();
    expect(await chart(page).locator(".sr-only table tbody tr").count()).toBe(4);
    await practitionerSelect(page).selectOption("dr petit");
    await expect(chart(page)).toHaveCount(0); // a single expense: a single month
  });

  test("in French, and without accessibility violations (light and dark)", async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await start(page, { data: historyData });
    await page.getByLabel("Language").selectOption("fr");
    await openHistory(page);
    await expect(chart(page).locator(".legend li")).toHaveText(["Reste à charge", "Reste à recevoir", "Remboursé"]);
    await expect(chart(page).locator("h3")).toHaveText("Mois par mois");
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const r = await new AxeBuilder({ page }).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 2).join(" | ")}`), scheme).toEqual([]);
    }
  });

  test("with many months it scrolls, and opens on the latest ones", async ({ page }) => {
    await start(page);
    await page.goto("/?demo");
    await openHistory(page);
    await chart(page).waitFor();
    const state = await chart(page).locator(".chart-scroll").evaluate((e) => ({ overflow: e.scrollWidth > e.clientWidth, atEnd: Math.abs(e.scrollLeft + e.clientWidth - e.scrollWidth) < 2 }));
    if (state.overflow) expect(state.atEnd).toBe(true);
    // The page itself never scrolls sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  });

  test("long histories keep the latest 36 months and say so", async ({ page }) => {
    const claims = Array.from({ length: 60 }, (_, k) => {
      const d = new Date(Date.UTC(2021, k, 15));
      return { ...historyData.claims[0]!, id: `long${k}`, label: `Visit ${k}`, date: d.toISOString().slice(0, 10) };
    });
    await start(page, { data: { version: 3, deleted: {}, claims } });
    await openHistory(page);
    await expect(chart(page).locator(".sr-only table tbody tr")).toHaveCount(36);
    await expect(chart(page).getByText("Showing the latest 36 months.")).toBeVisible();
    await saved(page);
  });
});

/** Expenses with chosen amounts (cents) in the given months of 2026, as raw stored data. */
const monthsData = (rows: { month: number; paid: number; expected: number; received?: number | null }[]) => ({
  version: 3, deleted: {},
  claims: rows.map((r, k) => ({
    ...historyData.claims[0]!, id: `m${k}`, label: `Visit ${k}`, date: `2026-${String(r.month).padStart(2, "0")}-10`, amount: r.paid,
    items: [{ id: `m${k}-i`, source: "mutuelle", expected: r.expected, due: "2026-12-01", received: r.received ?? null, receivedDate: r.received == null ? "" : "2026-12-02", writeOff: false, refused: false, refusedReason: "", lastChase: "" }],
  })),
});

test.describe("review fixes: chart numbers, phone, print, filters", () => {
  const chart = (page: Page) => page.locator(".chart-panel");
  const rects = (page: Page) => page.locator("svg.chart rect[class^=bar-]").evaluateAll((rs) =>
    rs.map((r) => ({ kind: r.getAttribute("class")!, y: Number(r.getAttribute("y")), h: Number(r.getAttribute("height")) })));

  test("more expected or received than paid: the bar stays inside the chart, and the tooltip says so", async ({ page }) => {
    await start(page, { data: monthsData([{ month: 1, paid: 1000, expected: 4000 }, { month: 2, paid: 3000, expected: 3000, received: 3000 }]) });
    await openHistory(page);
    const height = await page.locator("svg.chart").evaluate((e) => Number(e.getAttribute("height")));
    for (const r of await rects(page)) {
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.y + r.h).toBeLessThanOrEqual(height);
    }
    const title = (await chart(page).locator("svg.chart title").first().textContent()) ?? "";
    expect(title).toContain("Out-of-pocket €0.00");
    expect(title).toContain("(refunds exceed what was paid)");
    await expect(chart(page).locator("table tbody tr").first().locator("td").nth(1)).toHaveText("€0.00");
  });

  test("tiny and huge amounts: every part is visible and parts never overlap", async ({ page }) => {
    await start(page, { data: monthsData([{ month: 1, paid: 100_000_000, expected: 100_000_000, received: 99_999_999 }, { month: 2, paid: 1, expected: 1, received: null }]) });
    await openHistory(page);
    const all = await rects(page);
    expect(all.length).toBeGreaterThanOrEqual(3);
    for (const r of all) expect(r.h).toBeGreaterThanOrEqual(2);
    // Within one bar the parts follow each other without overlapping.
    const bars = await page.locator("svg.chart g:has(> rect[class^=bar-])").evaluateAll((gs) =>
      gs.map((g) => [...g.querySelectorAll("rect")].map((r) => [Number(r.getAttribute("y")), Number(r.getAttribute("height"))] as [number, number]).sort((a, b) => a[0] - b[0])));
    for (const parts of bars) for (let k = 1; k < parts.length; k++) expect(parts[k - 1]![0] + parts[k - 1]![1]).toBeLessThanOrEqual(parts[k]![0] + 0.001);
  });

  test("the parts look different without colour: striped, outlined and solid", async ({ page }) => {
    await start(page, { data: monthsData([{ month: 1, paid: 3000, expected: 1000, received: 1000 }, { month: 2, paid: 3000, expected: 2000 }]) });
    await openHistory(page);
    const style = (sel: string) => page.locator(sel).first().evaluate((e) => { const c = getComputedStyle(e); return { fill: c.fill, stroke: c.stroke, width: c.strokeWidth }; });
    expect((await style("svg.chart .bar-pending")).fill).toContain("url(");
    expect((await style("svg.chart .bar-refunded")).width).toBe("1.5px");
    expect((await style("svg.chart .bar-cost")).fill).not.toContain("url(");
    // The legend shows the same three looks.
    expect(await page.locator(".swatch.pending").evaluate((e) => getComputedStyle(e).backgroundImage)).toContain("repeating-linear-gradient");
  });

  test("on a phone the History page never scrolls sideways, chart included", async ({ page }) => {
    const rows = Array.from({ length: 12 }, (_, k) => ({ month: k + 1, paid: 3000 + k * 500, expected: 2000, received: k % 2 ? 2000 : null }));
    await start(page, { data: monthsData(rows) });
    await openHistory(page);
    await chart(page).waitFor();
    const wider = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(wider).toBe(false);
  });

  test("printing: a short history is not stretched, and the legend colours are forced to print", async ({ page }) => {
    await start(page, { data: monthsData([{ month: 1, paid: 3000, expected: 2000, received: 2000 }, { month: 2, paid: 3000, expected: 2000 }]) });
    await openHistory(page);
    await page.emulateMedia({ media: "print" });
    const sizes = await page.locator("svg.chart").evaluate((e) => ({ drawn: e.getBoundingClientRect().width, natural: Number(e.getAttribute("width")) }));
    expect(Math.abs(sizes.drawn - sizes.natural)).toBeLessThan(1);
    const adjust = await page.locator(".swatch").first().evaluate((e) => getComputedStyle(e).getPropertyValue("print-color-adjust") || getComputedStyle(e).getPropertyValue("-webkit-print-color-adjust"));
    expect(adjust).toBe("exact");
    await page.emulateMedia({ media: "screen" });
  });

  test("the practitioners offered follow the type of care; a practitioner who is no longer offered falls back to all", async ({ page }) => {
    await start(page, { data: historyData });
    await openHistory(page);
    await panel(page).getByLabel("Family").selectOption("health");
    const offered = async () => (await practitionerSelect(page).locator("option").allInnerTexts()).map((t) => t.trim());
    await panel(page).getByLabel("Type of care").selectOption("specialist");
    expect(await offered()).toEqual(["All practitioners", "Dr Leroy", "Dr Petit"]);
    await practitionerSelect(page).selectOption("dr leroy");
    await panel(page).getByLabel("Type of care").selectOption("gp");
    expect(await offered()).toEqual(["All practitioners", "Dr Martin"]);
    await expect(practitionerSelect(page)).toHaveValue("all");
    await expect(page.locator(".tl-item")).not.toHaveCount(0); // not "no expense matches"
  });

  test("the CSV file name names the practitioner; the tables use the same spelling as the filter, whatever the period", async ({ page }) => {
    await start(page, { data: historyData });
    await openHistory(page);
    await panel(page).getByLabel("Family").selectOption("health");
    await period(page, "2026-03-01", "2026-04-30");
    // In that period "dr martin" (blood test) is written in lower case; the filter and the table agree on "Dr Martin".
    const names = (await page.locator(".breakdown").nth(1).locator("tbody tr th").allInnerTexts()).map((n) => n.trim());
    expect(names).toEqual(expect.arrayContaining(["Dr Martin", "Dr Petit"]));
    expect(await practitionerSelect(page).locator("option").allInnerTexts()).toContain("Dr Martin");
    await practitionerSelect(page).selectOption("dr petit");
    const [dl] = await Promise.all([page.waitForEvent("download"), panel(page).getByRole("button", { name: "Export to CSV" }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^history-health-dr-petit-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});
