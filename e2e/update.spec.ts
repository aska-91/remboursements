import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { expect, saved, test } from "./fixtures";

/** The built app on its own address, whose service worker can be given a new version, as a deployment does. */
let server: Server;
let version = 1;
let url = "";
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };

test.beforeEach(async () => {
  version = 1;
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const name = path === "/" ? "/index.html" : path;
    readFile(join("dist", name)).then(
      (body) => {
        res.writeHead(200, { "content-type": TYPES[extname(name)] ?? "application/octet-stream", "cache-control": "no-store" });
        res.end(name === "/sw.js" ? `${body.toString()}\n// version ${version}` : body);
      },
      () => { res.writeHead(404); res.end(); },
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://localhost:${(server.address() as AddressInfo).port}/`;
});
test.afterEach(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); });

test("a new version waits for the person: a discreet message, no reload by itself, and a button that switches", async ({ page, context }) => {
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const banner = page.getByText("A new version of the app is ready.");
  await expect(banner).toHaveCount(0); // the first installation is not an update

  const other = await context.newPage();
  await other.goto(url);
  version = 2;
  let loads = 0;
  page.on("load", () => loads++);
  await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.update()));
  await expect(banner).toBeVisible();
  await expect(other.getByText("A new version of the app is ready.")).toBeVisible();

  // Nothing moves while a form is being filled in, in this window or in another one that switches.
  await page.getByRole("button", { name: "+ New expense" }).click();
  await page.getByRole("dialog").getByLabel("Description (who, what)").fill("Being typed");
  await other.getByRole("button", { name: "Reload" }).click();
  await other.waitForEvent("load");
  await expect(other.getByText("A new version of the app is ready.")).toHaveCount(0);
  expect(loads).toBe(0);
  await expect(page.getByRole("dialog").getByLabel("Description (who, what)")).toHaveValue("Being typed");
  await page.getByRole("dialog").getByLabel("Amount paid (€)").fill("5");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await saved(page);

  await expect(banner).toBeVisible();
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(banner).toHaveCount(0);
  await expect(page.locator("article", { hasText: "Being typed" })).toBeVisible();
  expect(loads).toBe(1);
});

test("the Reload button asks first when the quick entry holds something, and only then", async ({ page }) => {
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  version = 2;
  await page.evaluate(() => navigator.serviceWorker.ready.then((r) => r.update()));
  const reload = page.getByRole("button", { name: "Reload", exact: true });
  await expect(reload).toBeVisible();
  await page.getByRole("button", { name: "Live", exact: true }).click();
  const q = page.locator(".quick");
  const dirty = page.locator(".quick form[data-dirty]");
  let loads = 0;
  page.on("load", () => loads++);

  // Once added, the sub-category stays for the next entry: that is nothing to lose. A new word is.
  await q.getByLabel("Amount (€)").fill("5");
  await expect(dirty).toHaveCount(1);
  await q.getByRole("button", { name: "Food", exact: true }).click();
  await q.getByRole("button", { name: "Add expense" }).click();
  await saved(page);
  await expect(dirty).toHaveCount(0);
  await q.getByLabel(/^Description/).fill("Market");
  await expect(dirty).toHaveCount(1);
  await q.getByLabel(/^Description/).fill("");
  await expect(dirty).toHaveCount(0);

  await q.getByLabel("Amount (€)").fill("7");
  await reload.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Reloading would lose it");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(q.getByLabel("Amount (€)")).toHaveValue("7");
  expect(loads).toBe(0);
  await reload.click();
  await dialog.getByRole("button", { name: "Reload and lose it" }).click();
  await expect.poll(() => loads).toBe(1);
  await expect(reload).toHaveCount(0);
});

for (const kept of [true, false]) {
  test(`the backup menu says whether the browser promised to keep the data (${kept})`, async ({ page }) => {
    await page.addInitScript((k) => { StorageManager.prototype.persisted = async () => k; }, kept);
    await page.goto(url);
    await page.locator("summary", { hasText: "Backup" }).click();
    await expect(page.locator("#kept")).toContainText(kept ? "has agreed to keep the data" : "has not promised to keep the data");
  });
}
