import type { Page } from "@playwright/test";
import { serveApp, type AppServer } from "./appServer";
import { expect, saved, test } from "./fixtures";

/** Two real builds, one after the other at the same address: the one under test, then another commit of it (made by playwright.config.ts). */
const next = "dist-next";
let app: AppServer;
test.beforeEach(async () => { app = await serveApp(); });
test.afterEach(() => app.close());

const banner = (page: Page) => page.getByText("A new version of the app is ready.");
const reload = (page: Page) => page.getByRole("button", { name: "Reload", exact: true });
const installed = async (page: Page) => {
  await page.goto(app.url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
};
const menu = (page: Page) => page.locator("summary", { hasText: "Backup" });
const versionShown = async (page: Page) => {
  await menu(page).click();
  const text = await page.locator("#version").innerText();
  await menu(page).click();
  return text;
};

test("opened after a deployment, the app says so, and Reload gives the new version with the data", async ({ page }) => {
  await installed(page);
  expect(await versionShown(page)).toMatch(/^Version of \d\d\/\d\d\/\d{4} \((?!next123)\S+\)$/);
  await page.getByRole("button", { name: "+ New expense" }).click();
  await page.getByRole("dialog").getByLabel("Description (who, what)").fill("Before the update");
  await page.getByRole("dialog").getByLabel("Amount paid (€)").fill("5");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await saved(page);

  app.dir = next;
  await page.reload(); // still the version kept on the device
  await expect(banner(page)).toBeVisible();
  expect(await versionShown(page)).not.toContain("next123");
  await page.reload(); // found again when it was already waiting
  await expect(banner(page)).toBeVisible();
  await reload(page).click();
  await expect(banner(page)).toHaveCount(0);
  await expect.poll(() => versionShown(page)).toContain("next123");
  await expect(page.locator("article", { hasText: "Before the update" })).toBeVisible();
});

test("open since before the deployment: found within the hour, or when the app comes back to the front", async ({ page }) => {
  await page.clock.install();
  await installed(page);
  await expect.poll(() => app.asked).toBeGreaterThan(0);
  app.dir = next;
  await page.clock.runFor(59 * 60_000);
  await expect(banner(page)).toHaveCount(0);
  await page.clock.runFor(2 * 60_000);
  await expect(banner(page)).toBeVisible();
  // Coming back, but not each time when it happens several times in a row.
  const asked = app.asked;
  const back = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.clock.runFor(5 * 60_000);
  await back();
  await expect.poll(() => app.asked).toBe(asked + 1);
  await back();
  await back();
  await page.evaluate(() => navigator.serviceWorker.getRegistration());
  expect(app.asked).toBe(asked + 1);
});

test("looked for from the Backup menu: up to date, new version, or no answer", async ({ page }) => {
  await installed(page);
  await menu(page).click();
  const look = page.getByRole("button", { name: "Check for an update" });
  const answer = page.locator("#update-result");
  await look.click();
  await expect(answer).toHaveText("Up to date");
  await expect(banner(page)).toHaveCount(0);
  app.dir = next;
  await look.click();
  await expect(answer).toHaveText("New version available: press Reload at the top of the page.");
  await expect(banner(page)).toBeVisible();
  await menu(page).click();
  await reload(page).click();
  await expect.poll(() => versionShown(page).catch(() => "")).toContain("next123");
  await app.close(); // nothing answers any more (the browser's offline switch for pages does not reach this request)
  await menu(page).click();
  await look.click();
  await expect(answer).toContainText("Could not check");
});

test("a server that never answers: said after ten seconds, and the button works again", async ({ page }) => {
  await installed(page);
  await expect.poll(() => app.asked).toBeGreaterThan(0); // the check made at start-up
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
  await menu(page).click();
  const look = page.getByRole("button", { name: "Check for an update" });
  const answer = page.locator("#update-result");
  app.silent = true;
  const asked = app.asked;
  await look.click();
  await expect(answer).toHaveText("Checking…");
  await expect(answer).toHaveText("Could not check. Look at the connection, then try again.", { timeout: 13_000 });
  expect(app.asked).toBe(asked + 1);
  // Not tried again by itself. The app itself still works.
  await page.waitForTimeout(1500);
  expect(app.asked).toBe(asked + 1);
  app.silent = false;
  app.dropped();
  await look.click();
  await expect(answer).toHaveText("Up to date");
});

test("while the app is locked nothing is said nor reloaded; it is said once the code is typed", async ({ page }) => {
  await installed(page);
  await menu(page).click();
  await page.getByRole("button", { name: "Set a code…" }).click();
  const dialog = page.getByRole("dialog");
  for (const label of ["New code", "Repeat the new code"]) await dialog.getByLabel(label, { exact: true }).fill("1234");
  await dialog.getByRole("button", { name: "Set the code", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Lock now" }).click();
  const code = page.locator(".lock-screen input[type=password]");
  await code.fill("12");
  let loads = 0;
  page.on("load", () => loads++);
  app.dir = next;
  await page.evaluate(async () => {
    const reg = (await navigator.serviceWorker.getRegistration())!;
    await reg.update();
    while (!reg.waiting) await new Promise((r) => setTimeout(r, 20));
  });
  await expect(banner(page)).toHaveCount(0);
  await expect(code).toHaveValue("12");
  expect(loads).toBe(0);
  await code.fill("1234");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(banner(page)).toBeVisible();
  expect(loads).toBe(0);
});

test("Reload waits for the files being attached", async ({ page }) => {
  await installed(page);
  await page.getByRole("button", { name: "+ New expense" }).click();
  await page.getByRole("dialog").getByLabel("Description (who, what)").fill("With a photo");
  await page.getByRole("dialog").getByLabel("Amount paid (€)").fill("5");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await saved(page);
  app.dir = next;
  await page.reload();
  await expect(banner(page)).toBeVisible();
  const picture = await page.screenshot();
  await page.evaluate(() => {
    const w = window as unknown as { go: () => void };
    const wait = new Promise<void>((r) => { w.go = r; });
    const real = window.createImageBitmap;
    window.createImageBitmap = (async (...a: unknown[]) => { await wait; return (real as (...x: unknown[]) => unknown)(...a); }) as typeof real;
  });
  await page.locator(".docs-toggle").click();
  await page.locator(".docs-picker").setInputFiles({ name: "p.png", mimeType: "image/png", buffer: picture });
  await expect(page.getByText("Adding the file…")).toBeVisible();
  await reload(page).click();
  await expect(page.locator(".toast")).toHaveText("Files are being attached. Reload once it is done.");
  await page.evaluate(() => (window as unknown as { go: () => void }).go());
  await expect(page.locator(".docs-toggle")).toHaveText("Documents (1 file)");
  await saved(page);
  await reload(page).click();
  await expect.poll(() => versionShown(page)).toContain("next123");
  await expect(page.locator(".docs-toggle")).toHaveText("Documents (1 file)");
});
