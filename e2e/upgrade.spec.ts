import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixtures";

/** Makes the app of this page a later version, whose database is one version ahead. */
const asLaterVersion = (page: Page) =>
  page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name: string, version?: number) { return open.call(this, name, version && name === "refund-tracker" ? version + 1 : version); };
  });

test("the app is updated in another window while a form is open here: nothing typed is lost, and each window says what it waits for", async ({ page, context }) => {
  await start(page, { demo: true });
  await page.locator("article").first().getByRole("button", { name: "Add note" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Note").fill("Typed before the update");

  const later = await context.newPage();
  await asLaterVersion(later);
  await later.goto("/");
  await expect(later.getByRole("alert")).toContainText("another window still has the previous version open");
  // The window with the form stays as it is.
  await expect(page.locator(".banner[role=alert]")).toContainText("This window will reload as soon as your entry is saved or closed");
  await expect(dialog.getByLabel("Note")).toHaveValue("Typed before the update");
  await dialog.getByRole("button", { name: "Add" }).click();

  // It lets go: the other one starts, with what was typed; this one (still the old version) does not start empty beside it.
  await expect(later.locator("article").first()).toBeVisible();
  await later.getByRole("searchbox").fill("Typed before the update");
  await expect(later.locator("article")).toHaveCount(1);
  await expect(page.getByRole("alert")).toContainText("newer version of the app than this one");
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  await expect(page.locator(".empty")).toHaveCount(0);
});

test("a window without anything typed reloads by itself, and says why", async ({ page, context }) => {
  await start(page, { demo: true });
  // The other window only asks; it does not change the version in the end, so that this one can start again.
  const other = await context.newPage();
  await other.goto("/icon.svg");
  const reloaded = page.waitForEvent("load");
  await other.evaluate(() => new Promise<void>((done) => {
    const q = indexedDB.open("refund-tracker", 3);
    q.onupgradeneeded = () => q.transaction!.abort();
    q.onerror = (e) => { e.preventDefault(); done(); };
  }));
  await reloaded;
  await expect(page.getByRole("status").filter({ hasText: "This window was reloaded because the app was updated" })).toBeVisible();
  await expect(page.locator("article").first()).toBeVisible();
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(page.getByText("This window was reloaded")).toHaveCount(0);
});

test("an amount typed in the quick entry is not lost either: the window waits until it is added or cleared", async ({ page, context }) => {
  await start(page, { demo: true });
  await page.getByRole("button", { name: "Live", exact: true }).click();
  const amount = page.locator(".quick").getByLabel("Amount (€)");
  await amount.fill("42");
  let loads = 0;
  page.on("load", () => loads++);
  const later = await context.newPage();
  await asLaterVersion(later);
  await later.goto("/");
  await expect(page.locator(".banner[role=alert]")).toContainText("in the quick entry: added or cleared");
  await expect(later.getByRole("alert")).toContainText("another window still has the previous version open");
  await page.waitForFunction((t) => performance.now() > t, (await page.evaluate(() => performance.now())) + 900); // it looks every 300 ms
  expect(loads).toBe(0);
  await expect(amount).toHaveValue("42");
  await page.locator(".quick").getByRole("button", { name: "Add expense" }).click();
  await expect(later.locator("article").first()).toBeVisible();
  await later.getByRole("searchbox").fill("Groceries");
  await expect(later.locator("article", { hasText: "€42.00" })).toHaveCount(1);
});
