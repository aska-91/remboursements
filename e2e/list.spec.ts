import type { Page } from "@playwright/test";
import { expect, saved, start, test, ymd } from "./fixtures";

/** `n` everyday expenses, "Purchase 001" being the latest. */
const many = (n: number) => ({
  version: 3, deleted: {},
  claims: Array.from({ length: n }, (_, k) => ({
    id: `p${k + 1}`, date: ymd(-30 - k), label: `Purchase ${String(k + 1).padStart(3, "0")}`, category: k % 2 ? "groceries" : "purchase", amount: 1000, items: [], log: [{ t: 1, text: "Expense created" }], mod: 1,
  })),
});
const chip = (page: Page, name: RegExp) => page.locator("button.chip", { hasText: name });
const count = (page: Page) => page.locator(".list-section [role=status]");

test("a long list is shown fifty at a time: the counts are those of the whole list, and the focus goes on from where it was", async ({ page }) => {
  await start(page, { data: many(120) });
  await chip(page, /^All/).click();
  const cards = page.locator("article");
  await expect(cards).toHaveCount(50);
  await expect(chip(page, /^All/)).toHaveText("All120");
  await expect(count(page)).toHaveText("50 of 120 expenses shown");
  await page.getByRole("button", { name: "Show 50 more" }).focus();
  await page.keyboard.press("Enter");
  await expect(cards).toHaveCount(100);
  await expect(page.locator("#claim-p51")).toBeFocused();
  await expect(count(page)).toHaveText("100 of 120 expenses shown");
  // The next Tab goes into that card, not back to the top of the page.
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement!.closest("article")?.querySelector("h3")?.id)).toBe("claim-p51");
  await page.getByRole("button", { name: "Show 20 more" }).click();
  await expect(cards).toHaveCount(120);
  await expect(page.locator("#claim-p101")).toBeFocused();
  await expect(page.getByRole("button", { name: /^Show \d+ more$/ })).toHaveCount(0);

  // A change keeps what is shown; another filter or search starts from the top again, over the whole list.
  await cards.nth(110).getByRole("button", { name: "Add note" }).click();
  await page.getByRole("dialog").getByLabel("Note").fill("kept");
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  await saved(page);
  await expect(cards).toHaveCount(120);
  await page.getByRole("searchbox").fill("Purchase 119");
  await expect(cards).toHaveCount(1);
  await expect(count(page)).toHaveText("1 expense shown");
  await page.getByRole("searchbox").fill("");
  await expect(cards).toHaveCount(50);
  await page.getByLabel("Category").selectOption("groceries");
  await expect(count(page)).toHaveText("50 of 60 expenses shown");
});

test("the list is not a live region: only the number of expenses is announced", async ({ page }) => {
  await start(page, { demo: true });
  await expect(page.locator(".list")).not.toHaveAttribute("aria-live", /.*/);
  await expect(count(page)).toHaveText(/^\d+ expenses shown$/);
  await page.getByRole("searchbox").fill("nothing like this");
  await expect(count(page)).toHaveText("0 expenses shown");
});

test("the printed history holds every month, those not on the screen too", async ({ page }) => {
  await start(page, { data: many(120) });
  await page.getByRole("button", { name: "History", exact: true }).click();
  await page.emulateMedia({ media: "print" });
  expect(await page.locator(".month").evaluateAll((ms) => ms.every((m) => getComputedStyle(m).contentVisibility === "visible"))).toBe(true);
  expect(await page.locator(".tl-item").count()).toBe(120);
});

test("an expense added or changed is always seen: the list goes as far as it, and puts back the filters that hide it", async ({ page }) => {
  // All just entered: they come first, by date, so that one dated long ago is the last of the list.
  const data = many(120);
  await start(page, { data: { ...data, claims: data.claims.map((c) => ({ ...c, mod: Date.now(), log: [{ t: Date.now(), text: "Expense created" }] })) } });
  const dialog = page.getByRole("dialog");
  const add = async (label: string) => {
    await page.getByRole("button", { name: "+ New expense" }).click();
    await dialog.getByLabel("Family").selectOption("other");
    await dialog.getByLabel("Description (who, what)").fill(label);
    await dialog.getByLabel("Expense date").fill(ymd(-900));
    await dialog.getByLabel("Amount paid (€)").fill("12");
    await dialog.getByRole("button", { name: "Save" }).click();
    await saved(page);
  };
  const title = (label: string) => page.locator("article h3", { hasText: label });
  await chip(page, /^All/).click();
  await add("Long ago");
  await expect(page.locator("article")).toHaveCount(121);
  await expect(title("Long ago")).toBeFocused();
  await expect(title("Long ago")).toBeInViewport();
  await expect(page.locator(".toast")).toContainText("Expense added");

  // Changed so that it goes far down: followed there.
  await chip(page, /^In progress/).click();
  await chip(page, /^All/).click();
  await expect(page.locator("article")).toHaveCount(50);
  await page.locator("article", { hasText: "Purchase 001" }).getByRole("button", { name: "Edit" }).click();
  await dialog.getByLabel("Expense date").fill(ymd(-800));
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(title("Purchase 001")).toBeInViewport();
  expect(await page.evaluate(() => document.activeElement!.closest("article")?.querySelector("h3")?.textContent)).toContain("Purchase 001");

  // Hidden by a search and another view.
  await chip(page, /^Archive/).click();
  await page.getByRole("searchbox").fill("nothing");
  await add("Found all the same");
  await expect(title("Found all the same")).toBeFocused();
  await expect(page.locator(".toast")).toHaveText("Expense added. Filters cleared to show it.");
  await expect(page.getByRole("searchbox")).toHaveValue("");
});
