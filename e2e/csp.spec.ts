import type { Page } from "@playwright/test";
import { expect, start, test } from "./fixtures";

/** The first cards may not have this action: shows more until one does. */
async function showWholeListUntil(page: Page, label: string) {
  const wanted = page.locator("article").getByRole("button", { name: label, exact: true });
  while (!(await wanted.count())) await page.locator(".list-more button").click({ timeout: 5000 });
}

/** Collects what the browser refuses because of the page's content security policy (console errors already fail every test). */
async function watch(page: Page) {
  const seen: string[] = [];
  await page.exposeFunction("__refused", (s: string) => { seen.push(s); });
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __refused: (s: string) => void }).__refused(`${e.violatedDirective} ${e.blockedURI} ${e.sample}`)));
  return seen;
}

test("nothing the app does on any screen or in any dialog is refused by its own security policy", async ({ page }) => {
  test.setTimeout(90_000);
  const refused = await watch(page);
  await page.goto("/?demo");
  await page.locator(".card").first().waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready); // the service worker is allowed too
  const dialog = page.getByRole("dialog");
  const close = async () => { await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0); };

  const views = page.locator("nav.views");
  const show = async (name: string) => {
    const tab = views.getByRole("button", { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-current", "page");
  };
  await expect(views.getByRole("button")).toHaveCount(6); // a new screen must be added below
  for (const name of ["Live", "History", "Insights"]) await show(name);
  for (const [name, add] of [["Budgets", "+ Add a budget"], ["Recurring", "+ Add a recurring expense"]] as const) {
    await show(name);
    await page.getByRole("button", { name: add }).click();
    await expect(dialog).toBeVisible();
    await close();
  }
  await show("Tracking");

  // Every kind of dialog opened from the cards.
  await page.locator("button.chip", { hasText: /^All/ }).click();
  for (const label of ["Edit", "Duplicate", "Add note", "Cancel expense", "Delete", "Mark received", "Chase", "Refused", "Mark as returned", "Mark as sent"]) {
    await showWholeListUntil(page, label);
    await page.locator("article").getByRole("button", { name: label, exact: true }).first().click();
    await expect(dialog, label).toBeVisible();
    await close();
  }
  // The documents of an expense: a picture and a PDF are shown, and another one can be added.
  for (const [name, shown] of [["example-care-sheet", "img"], ["example-return-proof", "a[target=_blank]"]] as const) {
    await page.getByRole("searchbox").fill(name);
    await expect(page.locator("article")).toHaveCount(1);
    await page.locator(".docs-toggle").click();
    await page.getByRole("button", { name: /^View/ }).click();
    await expect(dialog.locator(shown)).toBeVisible();
    await close();
    for (const label of ["Another document…", /^Rename/, /^Delete file/]) {
      await page.locator(".docs").getByRole("button", { name: label }).first().click();
      await expect(dialog).toBeVisible();
      await close();
    }
  }
  const picture = await page.screenshot();
  await page.locator(".docs-picker").setInputFiles({ name: "p.png", mimeType: "image/png", buffer: picture });
  await expect(page.locator(".docs").getByText("p.jpg")).toBeVisible();
  await page.getByRole("searchbox").fill("");
  await page.getByRole("button", { name: "Guide", exact: true }).click();
  await expect(dialog).toBeVisible();
  await close();

  // Files made on the device (Blob downloads).
  for (const name of ["Export to CSV (spreadsheet)", "Export the classified list (CSV)", "Export a full backup"]) {
    const button = page.getByRole("button", { name });
    if (!(await button.isVisible())) await page.locator("summary", { hasText: "Backup" }).click();
    const download = page.waitForEvent("download");
    await button.click();
    await download;
  }
  expect(refused).toEqual([]);
});

test("the code dialog, the locked screen and an import work under the policy", async ({ page }) => {
  const refused = await watch(page);
  await start(page, { demo: true });
  await page.locator("input[type=file]").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from('{"version":3,"claims":[],"deleted":{}}') });
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("summary", { hasText: "Backup" }).click();
  const calendar = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export dates to a calendar (.ics)" }).click();
  await calendar;
  if (!(await page.locator(".menu-pop").isVisible())) await page.locator("summary", { hasText: "Backup" }).click();
  await page.getByRole("button", { name: "Set a code…" }).click();
  await page.getByLabel("New code", { exact: true }).fill("1234");
  await page.getByLabel("Repeat the new code").fill("1234");
  await page.getByRole("button", { name: "Set the code" }).click();
  await expect(page.locator(".toast")).toHaveText("Code set");
  await page.reload();
  await page.getByLabel("Code").fill("1234");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.locator(".card").first()).toBeVisible();
  expect(refused).toEqual([]);
});

test("the policy is in force: no inline script, no connection to anywhere", async ({ browser, baseURL }) => {
  const page = await browser.newPage(); // without the check of console errors: they are what is expected here
  const refused = await watch(page);
  await page.goto(baseURL!);
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(policy).not.toContain("unsafe");
  const result = await page.evaluate(async () => {
    const s = document.createElement("script");
    s.textContent = "window.__ran = true";
    document.head.append(s);
    const reached = await fetch("https://example.com/").then(() => true, () => false);
    return { ran: "__ran" in window, reached };
  });
  expect(result).toEqual({ ran: false, reached: false });
  await expect.poll(() => refused.map((r) => r.split(" ")[0]).sort()).toEqual(["connect-src", "script-src-elem"]);
  await page.close();
});
