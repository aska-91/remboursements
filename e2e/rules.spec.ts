import type { Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { expect, start, test, ymd } from "./fixtures";

const tab = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const claims = (list: unknown[]) => ({ v: 2, deleted: {}, claims: list });

test.describe("rules shown on screen", () => {
  test("a refund line without an expected amount asks for it once its date has passed, without any alert", async ({ page }) => {
    await start(page, { data: claims([{ id: "z", date: ymd(-20), label: "Visit", cat: "Médecin généraliste", amount: 30, log: [], mod: 1,
      items: [{ id: "z1", source: "Mutuelle", expected: 0, due: ymd(-3) }] }]) });
    const card = page.locator("article", { hasText: "Visit" });
    await expect(card.locator(".pill").first()).toHaveText("Amount to fill in");
    await expect(card).toContainText("fill in the amount you expect");
    await expect(page.locator("main")).not.toContainText("Late");
    // A quiet line, not something to do.
    await expect(page.locator(".to-fill")).toContainText("1 refund has no expected amount yet: Visit");
    await expect(page.locator(".alert")).toHaveCount(0);
    await expect(page.locator(".tile", { hasText: "To do" }).locator(".v")).toHaveText("0");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await card.getByRole("button", { name: /^Fill in the amount/ }).click();
    const f = page.getByRole("dialog");
    await f.getByLabel("Expected amount (€)").fill("7,50");
    await f.getByRole("button", { name: "Save" }).click();
    await expect(card.locator(".pill").first()).toHaveText("Late"); // now there is something to chase
  });

  test("an item returned whose refund line was removed is finished, and can be archived", async ({ page }) => {
    await start(page, { data: claims([{ id: "r", date: ymd(-20), label: "Coat", cat: "Retour d'article", amount: 50, returnedDate: ymd(-10), log: [], mod: 1, items: [] }]) });
    await page.locator("button.chip", { hasText: "Done" }).click();
    await page.locator("article", { hasText: "Coat" }).getByRole("button", { name: /^Archive/ }).click();
    await expect(page.locator("button.chip", { hasText: "Archive" }).locator(".c")).toHaveText("1");
  });

  test("an expense dated later is in the totals, and said to be upcoming", async ({ page }) => {
    await start(page, { data: claims([{ id: "f", date: ymd(40), label: "Trip", cat: "Achat", amount: 100, log: [], mod: 1, items: [] }]) });
    await expect(page.locator(".tile", { hasText: "Out-of-pocket" })).toContainText("of which €100.00 upcoming");
    await tab(page, "Insights");
    await expect(page.locator("main")).not.toContainText("NaN");
  });

  test("the live view and the insights say what is dated later this month, and do not count it", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-06-15T10:00:00Z")); // a month with days ahead, whatever the real date
    await start(page, { data: claims([
      { id: "n", date: "2026-06-14", label: "Shirt", cat: "Achat", amount: 20, log: [], mod: 1, items: [] },
      { id: "f", date: "2026-06-25", label: "Trip", cat: "Achat", amount: 100, log: [], mod: 1, items: [] },
    ]) });
    await tab(page, "Live");
    await page.getByRole("combobox", { name: "Family" }).selectOption("all");
    await expect(page.locator(".tile.main .v")).toHaveText("€20.00");
    const cost = page.locator(".tile", { hasText: "Out-of-pocket" });
    await expect(cost.locator(".v")).toHaveText("€20.00");
    await expect(cost).toContainText("Not counted: €100.00 upcoming");
    await tab(page, "Insights");
    const insight = page.locator(".tile", { hasText: "Not counted: €100.00 upcoming" });
    await expect(insight.locator(".v")).toHaveText("€20.00");
    await tab(page, "Tracking");
    await expect(page.locator(".tile", { hasText: "Out-of-pocket" }).locator(".v")).toHaveText("€120.00");
  });

  test("the ring of the insights holds with expenses of zero euros only", async ({ page }) => {
    await start(page, { data: claims([{ id: "0", date: ymd(-1), label: "Free visit", cat: "Médecin généraliste", amount: 0, log: [], mod: 1, items: [] }]) });
    await tab(page, "Insights");
    await expect(page.locator("svg.donut")).toBeVisible();
    expect(await page.locator("main").innerHTML()).not.toContain("NaN");
  });
});

test("the message area is in the page before any message, so that a screen reader hears the first one", async ({ page }) => {
  await start(page);
  await expect(page.locator(".toast[role=status]")).toHaveCount(1);
  await expect(page.locator(".toast")).toHaveText("");
  expect(await page.locator(".toast").evaluate((e) => [getComputedStyle(e).display, getComputedStyle(e).visibility])).toEqual(["block", "visible"]);
  await page.locator(".toast").evaluate((e) => { (window as unknown as { area: Element }).area = e; });
  await page.locator("summary", { hasText: "Backup" }).click();
  await page.getByRole("button", { name: /^Erase all my data/ }).click();
  await expect(page.locator(".toast")).toHaveText("There is nothing to erase.");
  expect(await page.evaluate(() => (window as unknown as { area: Element }).area === document.querySelector(".toast"))).toBe(true);
});
