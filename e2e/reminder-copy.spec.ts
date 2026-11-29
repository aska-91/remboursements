import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, saved, start, test, ymd } from "./fixtures";
import { historyData } from "./historyData";

const fmt = (s: string) => s.split("-").reverse().join("/");
const openMenu = (page: Page) => page.locator("summary", { hasText: /Backup|Sauvegarde/ }).click();
const banner = (page: Page) => page.locator(".banner.warn", { hasText: /backup|sauvegarde/i });
const allView = (page: Page) => page.locator("button.chip", { hasText: /^(All|Tous)/ }).click();

/** The same data, made today: nothing to remind about yet. */
const freshData = () => ({
  ...historyData,
  claims: historyData.claims.map((c) => ({ ...c, mod: Date.now(), log: [{ t: Date.now(), text: "created" }] })),
});

test.describe("backup reminder", () => {
  test("data that was never exported: a reminder; exporting from it removes it and is remembered", async ({ page }) => {
    await start(page, { data: historyData });
    await expect(banner(page)).toContainText("You have not exported a backup yet");
    await openMenu(page);
    await expect(page.locator("#last-backup")).toHaveText("No full backup exported yet.");
    await page.keyboard.press("Escape");
    const [dl] = await Promise.all([page.waitForEvent("download"), banner(page).getByRole("button", { name: "Export a backup now" }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^refund-tracker-backup-/);
    await expect(banner(page)).toHaveCount(0);
    await openMenu(page);
    await expect(page.locator("#last-backup")).toHaveText(`Last full backup: ${fmt(ymd(0))}`);
    await saved(page);
    await page.reload();
    await expect(banner(page)).toHaveCount(0);
    await openMenu(page);
    await expect(page.locator("#last-backup")).toContainText("Last full backup");
  });

  test("'remind me in a week' hides it, also after a reload", async ({ page }) => {
    await start(page, { data: historyData });
    await banner(page).getByRole("button", { name: "Remind me in a week" }).click();
    await expect(banner(page)).toHaveCount(0);
    await page.reload();
    await page.locator(".chip").first().waitFor();
    await expect(banner(page)).toHaveCount(0);
  });

  test("a CSV export is not a backup: the reminder stays", async ({ page }) => {
    await start(page, { data: historyData });
    await openMenu(page);
    await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export to CSV (spreadsheet)" }).click()]);
    await expect(banner(page)).toBeVisible();
  });

  test("recent data: no reminder", async ({ page }) => {
    await start(page, { data: freshData() });
    await expect(banner(page)).toHaveCount(0);
  });

  test("an export made in the demo does not count for the user's own data", async ({ page }) => {
    await start(page, { data: historyData });
    await openMenu(page);
    await page.getByRole("button", { name: "Try with sample data" }).click();
    await expect(page.locator(".banner.demo")).toBeVisible();
    await expect(banner(page)).toHaveCount(0); // no reminder in the demo
    await openMenu(page);
    await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export a full backup" }).click()]);
    await page.getByRole("button", { name: "Leave the demo" }).first().click();
    await expect(banner(page)).toContainText("You have not exported a backup yet");
  });

  test("while the automatic file copy is active there is nothing to remind", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { showSaveFilePicker: () => Promise<FileSystemFileHandle> }).showSaveFilePicker = async () =>
        (await navigator.storage.getDirectory()).getFileHandle("autosave.json", { create: true });
    });
    await start(page, { data: historyData });
    await expect(banner(page)).toBeVisible();
    await openMenu(page);
    await page.getByRole("button", { name: "Save automatically to a file…" }).click();
    await expect(banner(page)).toHaveCount(0);
  });

  test("in French, and without accessibility violations (light and dark)", async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await start(page, { data: historyData });
    await page.getByLabel("Language").selectOption("fr");
    await expect(banner(page)).toContainText("Vous n'avez pas encore exporté de sauvegarde");
    await expect(banner(page).getByRole("button", { name: "Me le rappeler dans une semaine" })).toBeVisible();
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const r = await new AxeBuilder({ page }).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 2).join(" | ")}`), scheme).toEqual([]);
    }
  });
});

test.describe("duplicate an expense", () => {
  test("a health expense: same type, amount and lines, today's date, nothing received", async ({ page }) => {
    await start(page, { data: freshData() });
    await allView(page);
    const original = page.locator("article", { hasText: "Dr Petit, cardiologist" });
    await original.getByRole("button", { name: "Duplicate" }).click();
    const f = page.getByRole("dialog");
    await expect(f.locator("h2")).toHaveText("New expense (copy)");
    await expect(f.getByRole("status").first()).toContainText("Based on “Dr Petit, cardiologist” of 18/03/2026");
    await expect(f.getByLabel("Description (who, what)")).toHaveValue("Dr Petit, cardiologist");
    await expect(f.getByLabel("Expense date")).toHaveValue(ymd(0));
    await expect(f.getByLabel("Type of care")).toHaveValue("specialist");
    await expect(f.getByLabel("Amount paid (€)")).toHaveValue("80");
    expect(await f.locator(".exp-row input[type=number]").evaluateAll((es) => es.map((e) => (e as HTMLInputElement).value))).toEqual(["30", "30"]);
    expect(await f.locator(".exp-row input[type=date]").evaluateAll((es) => es.map((e) => (e as HTMLInputElement).value))).toEqual([ymd(7), ymd(14)]);
    await f.getByRole("button", { name: "Save" }).click();
    await expect(f).toBeHidden();
    // The copy is a new, separate expense with no payment; the original is untouched.
    const cards = page.locator("article", { hasText: "Dr Petit, cardiologist" });
    await expect(cards).toHaveCount(2);
    // The list is sorted by urgency, so find each one by its date rather than by its position.
    const copy = cards.filter({ hasText: `paid on ${fmt(ymd(0))}` });
    const old = cards.filter({ hasText: "paid on 18/03/2026" });
    await expect(copy).toHaveCount(1);
    await expect(copy).toContainText("Paid €80.00");
    await expect(copy.locator(".item").first()).toContainText("expected");
    await expect(copy.locator(".item").first()).not.toContainText("Received on");
    await expect(copy.locator(".pill").first()).toHaveText("Pending");
    await expect(old.locator(".item").first()).toContainText("€30.00 received");
  });

  test("a purchase keeps its store and sub-category but not its return dates", async ({ page }) => {
    await start(page, { data: freshData() });
    await allView(page);
    await page.locator("article", { hasText: "Tent" }).getByRole("button", { name: "Duplicate" }).click();
    const f = page.getByRole("dialog");
    await expect(f.getByRole("combobox", { name: "Store", exact: true })).toHaveValue("decathlon");
    await expect(f.getByLabel("Sub-category (optional)")).toHaveValue("Sport");
    await expect(f.getByLabel("Returned on")).toHaveValue("");
    await expect(f.getByLabel("Parcel tracking number")).toHaveValue("");
    await f.getByLabel("Description (who, what)").fill("Second tent");
    await f.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("article", { hasText: "Second tent" })).toHaveCount(1);
  });

  test("in French the button and title are translated; the dialog has no accessibility violations", async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await start(page, { data: freshData() });
    await page.getByLabel("Language").selectOption("fr");
    await allView(page);
    await page.locator("article", { hasText: "Dr Petit" }).getByRole("button", { name: "Dupliquer" }).click();
    await expect(page.getByRole("dialog").locator("h2")).toHaveText("Nouvelle dépense (copie)");
    const r = await new AxeBuilder({ page }).include("dialog").analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 2).join(" | ")}`)).toEqual([]);
  });
});

test.describe("modelling a new expense on a previous one", () => {
  test("leaving the description with a known one fills in the rest, and says so", async ({ page }) => {
    await start(page, { data: freshData() });
    await page.getByRole("button", { name: "+ New expense" }).click();
    const f = page.getByRole("dialog");
    // The descriptions used before are suggested.
    const suggestions = await f.locator("#label-suggestions option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(suggestions).toContain("Dr Petit, cardiologist");
    expect(new Set(suggestions).size).toBe(suggestions.length);
    await f.getByLabel("Description (who, what)").fill("dr petit, CARDIOLOGIST");
    await f.getByLabel("Description (who, what)").press("Tab");
    await expect(f.getByLabel("Type of care")).toHaveValue("specialist");
    await expect(f.getByLabel("Amount paid (€)")).toHaveValue("80");
    await expect(f.locator(".exp-row input[type=number]").first()).toHaveValue("30");
    await expect(f.getByRole("status")).toContainText("Filled in from your expense “Dr Petit, cardiologist” of 18/03/2026");
    // Everything can still be changed, and the copy is saved as a new expense.
    await f.getByLabel("Amount paid (€)").fill("85");
    await f.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("article", { hasText: "Paid €85.00" })).toHaveCount(1);
  });

  test("nothing is overwritten once something was entered", async ({ page }) => {
    await start(page, { data: freshData() });
    await page.getByRole("button", { name: "+ New expense" }).click();
    const f = page.getByRole("dialog");
    await f.getByLabel("Amount paid (€)").fill("12");
    await f.getByLabel("Refund line 1").getByLabel("Expected amount (€)").fill("7");
    await f.getByLabel("Description (who, what)").fill("Dr Petit, cardiologist");
    await f.getByLabel("Description (who, what)").press("Tab");
    await expect(f.getByLabel("Amount paid (€)")).toHaveValue("12");
    await expect(f.getByRole("status")).toHaveCount(0);
  });

  test("an unknown description fills in nothing; editing an expense never prefills", async ({ page }) => {
    await start(page, { data: freshData() });
    await page.getByRole("button", { name: "+ New expense" }).click();
    const f = page.getByRole("dialog");
    await f.getByLabel("Description (who, what)").fill("Something new");
    await f.getByLabel("Description (who, what)").press("Tab");
    await expect(f.getByLabel("Amount paid (€)")).toHaveValue("");
    await f.getByRole("button", { name: "Cancel" }).click();
    // Editing: changing the description to a known one does not overwrite the amount.
    await page.locator("article", { hasText: "Backpack" }).getByRole("button", { name: "Edit" }).click();
    const e = page.getByRole("dialog");
    await e.getByLabel("Description (who, what)").fill("Dr Petit, cardiologist");
    await e.getByLabel("Description (who, what)").press("Tab");
    await expect(e.getByLabel("Amount paid (€)")).toHaveValue("49");
    expect(await e.locator("#label-suggestions option").count()).toBe(0);
  });

  test("the file of the duplicate is a real backup-safe expense: it appears in the exported backup", async ({ page }, info) => {
    await start(page, { data: freshData() });
    await allView(page);
    await page.locator("article", { hasText: "Jacket" }).getByRole("button", { name: "Duplicate" }).click();
    await page.getByRole("dialog").getByLabel("Description (who, what)").fill("Jacket, second");
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await saved(page);
    await openMenu(page);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export a full backup" }).click()]);
    const file = info.outputPath("backup.json");
    await dl.saveAs(file);
    const labels = (JSON.parse(await readFile(file, "utf8")).claims as { label: string; store: string }[]).map((c) => [c.label, c.store]);
    expect(labels).toContainEqual(["Jacket, second", "Zara"]);
  });
});
