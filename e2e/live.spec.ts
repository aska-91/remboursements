import type { Page } from "@playwright/test";
import { expect, saved, start, test } from "./fixtures";

const tab = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const allView = (page: Page) => page.locator("button.chip", { hasText: /^All/ }).click();

test.describe("live view and quick entry", () => {
  test("adds an everyday expense in a few taps, keeps the form ready for the next one, and updates the figures at once", async ({ page }) => {
    await start(page);
    await tab(page, "Live");
    await expect(page.getByRole("combobox", { name: "Family" })).toHaveValue("groceries");
    await expect(page.locator(".tile.main .v")).toHaveText("€0.00");
    await expect(page.getByText("Nothing recorded this month yet.").first()).toBeVisible();

    const q = page.locator(".quick");
    await q.getByLabel("Amount (€)").fill("12,50");
    await q.getByRole("button", { name: "Food", exact: true }).click();
    await expect(q.getByRole("button", { name: "Food", exact: true })).toHaveAttribute("aria-pressed", "true");
    await q.getByRole("button", { name: "Add expense" }).click();
    await expect(page.getByText("€12.50 added to Groceries")).toBeVisible();
    // The confirmation also stays in the form, with the new total, after the toast is gone.
    await expect(q.getByRole("status")).toHaveText("€12.50 added · this month so far: €12.50");
    await expect(page.locator(".tile.main .v")).toHaveText("€12.50");
    await expect(page.locator("#live-recent")).toBeVisible();
    await expect(page.locator(".panel", { has: page.locator("#live-recent") })).toContainText("Food");
    await expect(page.locator(".panel", { has: page.locator("#live-by") })).toContainText("€12.50");
    // Ready for the next one: amount cleared and focused, the sub-category kept.
    await expect(q.getByLabel("Amount (€)")).toHaveValue("");
    await expect(q.getByLabel("Amount (€)")).toBeFocused();
    await expect(q.getByRole("button", { name: "Food", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.type("7.25");
    await page.keyboard.press("Enter");
    await expect(page.locator(".tile.main .v")).toHaveText("€19.75");

    // It is an ordinary expense: found in the list, with its journal, and kept after a reload.
    await saved(page);
    await page.reload();
    await tab(page, "Tracking");
    // Visible at once in the view shown by default, without looking for it.
    await expect(page.locator("button.chip", { hasText: "In progress" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("button.chip", { hasText: "In progress" }).locator(".c")).toHaveText("2");
    await expect(page.locator("article", { hasText: "Food" })).toHaveCount(2);
    await allView(page);
    await expect(page.locator("article", { hasText: "Food" })).toHaveCount(2);
  });

  test("axis amounts fit in the chart margin even above a thousand euros, and the page does not overflow", async ({ page }) => {
    await start(page);
    await tab(page, "Live");
    const q = page.locator(".quick");
    await q.getByLabel("Amount (€)").fill("12 500");
    await q.getByRole("button", { name: "Add expense" }).click();
    await expect(page.locator(".tile.main .v")).toHaveText("€12,500.00");
    const clipped = await page.locator("svg.live-chart .axis").evaluateAll((els) => els.filter((e) => (e as SVGTextElement).getBBox().x < 0).map((e) => e.textContent));
    expect(clipped).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  test("a long description does not push the amount out of its panel", async ({ page }) => {
    await start(page);
    await tab(page, "Live");
    const q = page.locator(".quick");
    await q.getByLabel("Amount (€)").fill("5");
    await q.getByLabel("Description (optional)").fill("https://example.com/" + "a".repeat(90));
    await q.getByRole("button", { name: "Add expense" }).click();
    const panel = page.locator(".panel", { has: page.locator("#live-recent") });
    const [p, a] = await Promise.all([panel.boundingBox(), panel.locator("strong").first().boundingBox()]);
    expect(a!.x + a!.width).toBeLessThanOrEqual(p!.x + p!.width);
  });

  test("an empty amount gets the app's own message, not the browser's", async ({ page }) => {
    await start(page);
    await tab(page, "Live");
    await page.locator(".quick").getByRole("button", { name: "Add expense" }).click();
    await expect(page.locator(".quick").getByRole("alert")).toHaveText("Enter an amount above zero, for example 12.50.");
  });

  test("refuses a missing or wrong amount with a message", async ({ page }) => {
    await start(page);
    await tab(page, "Live");
    const q = page.locator(".quick");
    await q.getByLabel("Amount (€)").fill("abc");
    await q.getByRole("button", { name: "Add expense" }).click();
    await expect(q.getByRole("alert")).toHaveText("Enter an amount above zero, for example 12.50.");
    await expect(q.getByLabel("Amount (€)")).toBeFocused();
    await expect(page.locator(".tile.main .v")).toHaveText("€0.00");
  });

  test("shows the monthly budget of the family with the progress, and links to Budgets", async ({ page }) => {
    await start(page);
    await tab(page, "Live");
    await expect(page.getByText("No monthly budget for this family.")).toBeVisible();
    await page.getByRole("button", { name: "Set one in Budgets." }).click();
    await page.getByRole("button", { name: "+ Add a budget" }).click();
    const d = page.getByRole("dialog");
    await d.locator("label.f", { hasText: /^Family/ }).locator("select").selectOption("groceries");
    await d.getByLabel("Limit (€)").fill("100");
    await d.getByRole("button", { name: "Save" }).click();
    await tab(page, "Live");
    const q = page.locator(".quick");
    await q.getByLabel("Amount (€)").fill("85");
    await q.getByRole("button", { name: "Add expense" }).click();
    const panel = page.locator(".panel", { has: page.locator("#live-budget") });
    await expect(panel).toContainText("€85.00 of €100.00 · 85%");
    await expect(panel.locator(".pill")).toHaveText("Close to the limit");
  });

  test("care and 'all families' explain where to add an expense instead of showing the quick form", async ({ page }) => {
    await start(page);
    await tab(page, "Live");
    await page.getByRole("combobox", { name: "Family" }).selectOption("health");
    await expect(page.locator(".quick")).toHaveCount(0);
    await expect(page.getByText("For care, use + New expense")).toBeVisible();
    await page.getByRole("combobox", { name: "Family" }).selectOption("all");
    await expect(page.getByText("Choose a family to use quick entry.")).toBeVisible();
  });
});

test.describe("live view in the demo, in French", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`shows the comparison with last month, the budget and the chart, with no accessibility violations (${scheme})`, async ({ page }) => {
      const { default: AxeBuilder } = await import("@axe-core/playwright");
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript(() => localStorage.setItem("refund-tracker-lang", "fr"));
      await page.goto("/?demo");
      await tab(page, "En direct");
      await expect(page.getByRole("heading", { name: "En direct" })).toBeVisible();
      await expect(page.locator(".tile", { hasText: "Mois dernier, mêmes jours" })).toContainText("€");
      await expect(page.locator(".panel", { has: page.locator("#live-budget") }).locator(".pill")).toBeVisible();
      await expect(page.locator("svg.live-chart")).toBeVisible();
      await expect(page.locator(".quick").getByRole("button", { name: "Ajouter la dépense" })).toBeVisible();
      const r = await new AxeBuilder({ page }).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
