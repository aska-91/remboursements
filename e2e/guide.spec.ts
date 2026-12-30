import type { Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { expect, start, test } from "./fixtures";

const openGuide = (page: Page, name = "Guide") => page.getByRole("button", { name, exact: true }).click();

test.describe("guide", () => {
  test("opens from the header, one section at a time, and its buttons lead to the screens", async ({ page }) => {
    await start(page);
    await openGuide(page);
    const dialog = page.getByRole("dialog", { name: "How to use My expenses" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("details[open]")).toHaveCount(1);
    await dialog.getByText("7. Insights: charts and statistics").click();
    await expect(dialog.locator("details[open]")).toHaveCount(1);
    await dialog.getByRole("button", { name: "Open the insights" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Insights", level: 2 })).toBeVisible();

    await openGuide(page);
    await page.getByRole("dialog").getByRole("button", { name: "Add an expense" }).click();
    await expect(page.getByRole("dialog", { name: /expense/i })).toBeVisible();
  });

  test("starts the demo and leaves it", async ({ page }) => {
    await start(page);
    await openGuide(page);
    await page.getByRole("button", { name: "Try it with sample data" }).click();
    await page.locator(".card").first().waitFor();
    await openGuide(page);
    await expect(page.getByText("You are in the demo: everything you see is invented")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Leave the demo" }).click();
    await page.locator(".empty").first().waitFor();
  });

  for (const lang of ["en", "fr"] as const) {
    test(`${lang}: no accessibility violation, light and dark`, async ({ page }) => {
      await page.addInitScript((l) => localStorage.setItem("refund-tracker-lang", l), lang);
      await start(page);
      await openGuide(page);
      await page.getByRole("dialog").waitFor();
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const r = await new AxeBuilder({ page }).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
      }
    });
  }
});
