import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { expect, saved, start, test, showWholeList } from "./fixtures";
import { historyData } from "./historyData";

const mine = {
  version: 3, deleted: {},
  // An expense still waiting for its refund, so it shows in the default "In progress" view.
  claims: [{ ...historyData.claims.find((c) => c.id === "s3")!, id: "mine", label: "My own expense" }],
};
const openMenu = (page: Page) => page.locator("summary", { hasText: /Backup|Sauvegarde/ }).click();
const allView = async (page: Page) => { await page.locator("button.chip", { hasText: /^(All|Toutes)/ }).click(); await showWholeList(page); };

test.describe("demo mode", () => {
  test("from the empty screen: sample data covering every case, then back to a blank app", async ({ page }) => {
    await start(page);
    await page.getByRole("button", { name: "See the app with sample data" }).click();
    await expect(page.locator(".banner.demo")).toContainText("Demo mode");
    await expect(page.locator("html")).toHaveAttribute("data-demo", "");
    await expect(page).toHaveTitle(/^Demo · /);
    await allView(page);
    expect(await page.locator(".card").count()).toBeGreaterThanOrEqual(24);
    // The overview and the to-do list have something to show, and so has the history.
    await expect(page.locator(".alert").first()).toBeVisible();
    await expect(page.locator(".tile .v").first()).not.toHaveText("€0.00");
    await page.getByRole("button", { name: "History" }).click();
    await expect(page.locator(".tl-item").first()).toBeVisible();
    // Every status pill is present in the list.
    await page.getByRole("button", { name: "Tracking" }).click();
    await allView(page);
    const pills = new Set((await page.locator(".card > .card-top .pill").allInnerTexts()).map((t) => t.trim()));
    for (const s of ["Pending", "Partial", "Received", "Late", "Gap to chase", "To return", "Request to send", "Refused", "Cancelled"]) expect(pills.has(s), s).toBe(true);
    // Leaving the demo returns to the blank app.
    await page.getByRole("button", { name: "Leave the demo" }).first().click();
    await expect(page.locator(".empty")).toBeVisible();
    await expect(page.locator(".banner.demo")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute("data-demo", "");
  });

  test("the user's own data is never touched, whatever is done in the demo", async ({ page }) => {
    await start(page, { data: mine });
    await expect(page.locator("article", { hasText: "My own expense" })).toHaveCount(1);
    await openMenu(page);
    await page.getByRole("button", { name: "Try with sample data" }).click();
    await expect(page.locator(".banner.demo")).toBeVisible();
    await expect(page.locator("article", { hasText: "My own expense" })).toHaveCount(0);
    // Do something in the demo: add an expense, and erase is not offered.
    await page.getByRole("button", { name: "+ New expense" }).click();
    await page.getByRole("dialog").getByLabel("Description (who, what)").fill("Demo only expense");
    await page.getByRole("dialog").getByLabel("Amount paid (€)").fill("12");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await saved(page);
    await openMenu(page);
    await expect(page.getByRole("button", { name: "Erase all my data…" })).toHaveCount(0);
    await expect(page.getByText("Save automatically to a new file…")).toHaveCount(0);
    await page.getByRole("button", { name: "Leave the demo" }).last().click();
    await expect(page.locator(".banner.demo")).toHaveCount(0);
    await expect(page.locator("article", { hasText: "My own expense" })).toHaveCount(1);
    await expect(page.locator("article", { hasText: "Demo only expense" })).toHaveCount(0);
    await allView(page);
    await expect(page.locator(".card")).toHaveCount(1);
  });

  test("the address ?demo opens it, a reload stays in it, and another tab shows the real data", async ({ page, context }) => {
    await start(page, { data: mine });
    await page.goto("/?demo");
    await expect(page.locator(".banner.demo")).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    await page.reload();
    await expect(page.locator(".banner.demo")).toBeVisible();
    const other = await context.newPage();
    await other.goto("/");
    await expect(other.locator(".banner.demo")).toHaveCount(0);
    await expect(other.locator("article", { hasText: "My own expense" })).toHaveCount(1);
  });

  test("in French: sample data and journals are in French", async ({ page }) => {
    await start(page);
    await page.getByLabel("Language").selectOption("fr");
    await page.getByRole("button", { name: "Voir l'application avec des données d'exemple" }).click();
    await expect(page.locator(".banner.demo")).toContainText("Mode démonstration");
    await allView(page);
    const card = page.locator("article", { hasText: "Lunettes" });
    await expect(card).toHaveCount(1);
    await card.locator("summary").click();
    await expect(card.locator(".logrow").first()).toContainText("Demande du solde de 90");
  });

  test("a backup exported in the demo is named and marked as a demo, and real data refuses it", async ({ page }, info) => {
    await start(page, { data: mine });
    await openMenu(page);
    await page.getByRole("button", { name: "Try with sample data" }).click();
    await expect(page.locator(".banner.demo")).toBeVisible();
    await openMenu(page);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export a full backup" }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^demo-my-expenses-backup-/);
    const file = info.outputPath("demo-backup.json");
    await dl.saveAs(file);
    expect(JSON.parse(await readFile(file, "utf8")).demo).toBe(true);
    const [csv] = await Promise.all([page.waitForEvent("download"), (async () => { await openMenu(page); await page.getByRole("button", { name: "Export to CSV (spreadsheet)" }).click(); })()]);
    expect(csv.suggestedFilename()).toMatch(/^demo-my-expenses-detail-/);
    // Real data refuses it, whatever the confirmation: nothing is added.
    await page.getByRole("button", { name: "Leave the demo" }).first().click();
    await expect(page.locator(".banner.demo")).toHaveCount(0);
    await openMenu(page);
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Import a backup" }).click()]);
    await chooser.setFiles(file);
    await expect(page.locator(".toast")).toContainText("exported from the demo");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await allView(page);
    await expect(page.locator(".card")).toHaveCount(1);
  });

  test("two tabs opening the demo at the same moment do not double the sample data", async ({ context, page }) => {
    await start(page);
    const a = await context.newPage();
    const b = await context.newPage();
    await Promise.all([a.goto("/?demo"), b.goto("/?demo")]);
    for (const p of [a, b]) {
      await p.locator(".banner.demo").waitFor();
      await allView(p);
    }
    const countA = await a.locator(".card").count();
    expect(countA).toBeGreaterThanOrEqual(24);
    expect(countA).toBeLessThan(700); // the sample is about 470 expenses; a doubled one would be about twice that
    await a.reload();
    await allView(a);
    expect(await a.locator(".card").count()).toBe(countA);
  });

  test("leaving the demo in one tab while another is still in it does not block starting it again", async ({ context, page }) => {
    await start(page);
    const t1 = await context.newPage();
    const t2 = await context.newPage();
    await t1.goto("/?demo");
    await t2.goto("/?demo");
    await t1.locator(".banner.demo").waitFor();
    await t2.locator(".banner.demo").waitFor();
    await t1.getByRole("button", { name: "Leave the demo" }).first().click();
    await expect(t1.locator(".empty")).toBeVisible();
    await t1.getByRole("button", { name: "See the app with sample data" }).click();
    await expect(t1.locator(".banner.demo")).toBeVisible({ timeout: 10_000 });
    await allView(t1);
    expect(await t1.locator(".card").count()).toBeGreaterThanOrEqual(24);
  });

  test("the address ?demo always starts with fresh sample data; ?demo=0 does not start it", async ({ context, page }) => {
    await start(page);
    await page.goto("/?demo");
    await page.getByRole("button", { name: "+ New expense" }).click();
    await page.getByRole("dialog").getByLabel("Description (who, what)").fill("Stale demo expense");
    await page.getByRole("dialog").getByLabel("Amount paid (€)").fill("5");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await saved(page);
    // A new tab opened on ?demo does not inherit it.
    const fresh = await context.newPage();
    await fresh.goto("/?demo");
    await fresh.locator(".banner.demo").waitFor();
    await allView(fresh);
    await expect(fresh.locator("article", { hasText: "Stale demo expense" })).toHaveCount(0);
    // ?demo=0 stays on the real data.
    const off = await context.newPage();
    await off.goto("/?demo=0");
    await expect(off.locator(".banner.demo")).toHaveCount(0);
    expect(new URL(off.url()).search).toBe("");
  });

  for (const scheme of ["light", "dark"] as const) {
  test(`the demo has no accessibility violations (${scheme})`, async ({ page }) => {
    test.slow(); // every card of the sample is checked, about 470: more than 30 s on the machines of GitHub
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await page.emulateMedia({ colorScheme: scheme });
    await start(page);
    await page.getByRole("button", { name: "See the app with sample data" }).click();
    await allView(page);
    const r = await new AxeBuilder({ page }).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
  });
  }
});

test.describe("erase all my data", () => {
  test("asks first (focus on Cancel), erases, and nothing comes back", async ({ page }) => {
    await start(page, { data: historyData });
    await openMenu(page);
    await page.getByRole("button", { name: "Erase all my data…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg).toContainText("all 12 expenses");
    await expect(dlg.getByRole("button", { name: "Cancel" })).toBeFocused();
    // Cancelling changes nothing.
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator(".chip").first()).toBeVisible();
    await openMenu(page);
    await page.getByRole("button", { name: "Erase all my data…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Erase everything" }).click();
    await expect(page.locator(".empty")).toBeVisible();
    // Still empty after another reload: the data taken over from the prototype is not imported again.
    await page.reload();
    await expect(page.locator(".empty")).toBeVisible();
    // The app works normally afterwards.
    await page.getByRole("button", { name: "Add my first expense" }).click();
    await page.getByRole("dialog").getByLabel("Description (who, what)").fill("After the reset");
    await page.getByRole("dialog").getByLabel("Amount paid (€)").fill("10");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(page.locator("article", { hasText: "After the reset" })).toHaveCount(1);
  });

  test("another open window reloads instead of saving its copy back", async ({ page, context }) => {
    await start(page, { data: historyData });
    const other = await context.newPage();
    await other.goto("/");
    await other.locator(".chip").first().waitFor();
    await openMenu(page);
    await page.getByRole("button", { name: "Erase all my data…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Erase everything" }).click();
    await expect(page.locator(".empty")).toBeVisible();
    await expect(other.locator(".empty")).toBeVisible();
    await other.reload();
    await expect(other.locator(".empty")).toBeVisible();
  });

  test("nothing to erase: says so", async ({ page }) => {
    await start(page);
    await openMenu(page);
    await page.getByRole("button", { name: "Erase all my data…" }).click();
    await expect(page.locator(".toast")).toHaveText("There is nothing to erase.");
  });
});
