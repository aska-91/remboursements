import type { Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { expect, start, test } from "./fixtures";

const tab = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const demoIn = async (page: Page, lang: "en" | "fr") => {
  await page.addInitScript((l) => localStorage.setItem("refund-tracker-lang", l), lang);
  await page.goto("/?demo");
  await page.locator(".card").first().waitFor();
};

test.describe("insights", () => {
  test("shows the statistics of the demo and answers to touch, mouse and keys", async ({ page }) => {
    await demoIn(page, "en");
    await tab(page, "Insights");
    await expect(page.getByRole("heading", { name: "Insights", level: 2 })).toBeFocused();
    await expect(page.locator(".tile.main .v")).not.toHaveText("€0.00");
    await expect(page.getByRole("heading", { name: "What stands out" })).toBeVisible();
    await expect(page.locator(".found li").first()).toBeVisible();

    // The ring: choosing a family shows its share in the middle.
    const ring = page.locator(".panel", { has: page.locator("#ins-donut") });
    await ring.getByRole("button", { name: /^Groceries/ }).click();
    await expect(ring.locator(".donut-k")).toHaveText(/\d+\u00a0?%/);
    await ring.getByRole("button", { name: /^Groceries/ }).click();
    await expect(ring.locator(".donut-k")).toHaveText("Total");

    // Month by month: hiding a family changes the total of the selected month; a month shows its detail.
    const months = page.locator(".panel", { has: page.locator("#ins-monthly") });
    const readout = months.locator(".ins-readout");
    const before = await readout.innerText();
    await months.getByRole("button", { name: "Groceries" }).click();
    await expect(months.getByRole("button", { name: "Groceries" })).toHaveAttribute("aria-pressed", "false");
    await months.locator("g.ins-bar").last().focus();
    expect(await readout.innerText()).not.toBe(before);
    await months.getByRole("button", { name: "Groceries" }).click();
    await months.locator("g.ins-bar").first().focus();
    await expect(readout).toContainText(/\d{4}/);

    // The calendar: arrow keys move the day.
    const cal = page.getByRole("application", { name: /Calendar of daily spending/ });
    await cal.focus();
    const heatReadout = page.locator(".panel", { has: page.locator("#ins-heat") }).locator(".ins-readout");
    const day = await heatReadout.innerText();
    await cal.press("ArrowLeft");
    expect(await heatReadout.innerText()).not.toBe(day);

    // Refunds and rankings.
    await expect(page.locator("#ins-refunds")).toBeVisible();
    const top = page.locator(".panel", { has: page.locator("#ins-top") });
    await top.getByRole("button", { name: "Practitioners" }).click();
    await expect(top.locator(".rank-list li").first()).toBeVisible();
  });

  test("filters by family and period, and says so when there is nothing", async ({ page }) => {
    await start(page);
    await tab(page, "Insights");
    await expect(page.getByText(/No expense in this period/)).toBeVisible();
    await page.goto("/?demo");
    await page.locator(".card").first().waitFor();
    await tab(page, "Insights");
    const before = await page.locator(".tile.main .v").innerText();
    await page.locator("label.f", { hasText: /^Family/ }).locator("select").selectOption("health");
    await expect(page.locator(".tile.main .v")).not.toHaveText(before);
    await page.locator("label.f", { hasText: /^Period/ }).locator("select").selectOption("3");
    await expect(page.locator("#ins-monthly")).toBeVisible();
  });

  test("the sentences under \"What stands out\" follow a change of language", async ({ page }) => {
    await demoIn(page, "en");
    await tab(page, "Insights");
    await expect(page.locator(".found")).toContainText("Most of the money goes to");
    await page.getByLabel("Language").selectOption("fr");
    await expect(page.getByRole("heading", { name: "Analyses", level: 2 })).toBeVisible();
    await expect(page.locator(".found")).not.toContainText("Most of the money");
    await expect(page.locator(".found")).toContainText("L'essentiel de l'argent");
  });

  for (const lang of ["en", "fr"] as const) {
    test(`${lang}: no accessibility violation (light and dark) and no horizontal overflow`, async ({ page }) => {
      await demoIn(page, lang);
      await tab(page, lang === "en" ? "Insights" : "Analyses");
      await page.locator("#ins-heat").waitFor();
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const r = await new AxeBuilder({ page }).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  }
});
