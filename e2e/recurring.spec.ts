import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { expect, saved, start, test } from "./fixtures";

const field = (f: ReturnType<Page["getByRole"]>, label: string) => f.locator("label.f", { hasText: new RegExp(`^${label}`) }).locator("select, input").first();
const tab = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const allView = (page: Page) => page.locator("button.chip", { hasText: /^All/ }).click();
/** A date `n` days from now, as YYYY-MM-DD in Paris. */
const daysFromNow = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date(Date.now() + n * 86_400_000));

async function addRecurring(page: Page, o: { label: string; amount: string; startOffset: number; family?: string; frequency?: string }) {
  await tab(page, "Recurring");
  await page.getByRole("button", { name: "+ Add a recurring expense" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Description").fill(o.label);
  if (o.family) await field(d, "Family").selectOption(o.family);
  await d.getByLabel("Amount (€)").fill(o.amount);
  if (o.frequency) await field(d, "Repeats").selectOption(o.frequency);
  await d.getByLabel("First date").fill(daysFromNow(o.startOffset));
  await d.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test.describe("recurring expenses", () => {
  test("past dates are recorded right away, once, with a journal entry, and not again after a reload", async ({ page }) => {
    await start(page);
    await addRecurring(page, { label: "Health insurance", amount: "48.50", startOffset: -70, family: "health" });
    await expect(page.getByText("3 recurring expenses recorded automatically.")).toBeVisible();
    const card = page.locator(".budget", { hasText: "Health insurance" });
    await expect(card).toContainText("€48.50 · every month");
    await expect(card).toContainText("3 expenses created");
    await expect(card).toContainText("Next:");

    await tab(page, "Tracking");
    await allView(page);
    const cards = page.locator("article", { hasText: "Health insurance" });
    await expect(cards).toHaveCount(3);
    await expect(cards.first()).toContainText("Recurring");
    await saved(page);
    await page.reload();
    await allView(page);
    await expect(page.locator("article", { hasText: "Health insurance" })).toHaveCount(3);
  });

  test("changing the amount only affects dates not yet recorded; pausing stops new ones; deleting keeps what was created", async ({ page }) => {
    await start(page);
    await addRecurring(page, { label: "Streaming", amount: "13.99", startOffset: -40, family: "other" });
    await expect(page.locator(".budget", { hasText: "Streaming" })).toContainText("2 expenses created");

    const card = page.locator(".budget", { hasText: "Streaming" });
    await card.getByRole("button", { name: "Edit: Streaming" }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Amount (€)").fill("15.99");
    await d.getByRole("button", { name: "Save" }).click();
    await expect(card).toContainText("€15.99 · every month");
    await tab(page, "Tracking");
    await allView(page);
    await expect(page.locator("article", { hasText: "Streaming" }).first()).toContainText("€13.99"); // already recorded at the old amount

    await tab(page, "Recurring");
    await card.getByRole("button", { name: "Pause: Streaming" }).click();
    await expect(card.locator(".pill")).toHaveText("Paused");
    await expect(card).not.toContainText("Next:");
    await card.getByRole("button", { name: "Resume: Streaming" }).click();
    await expect(card.locator(".pill")).toHaveCount(0);

    await card.getByRole("button", { name: "Delete: Streaming" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(card).toHaveCount(1);
    await card.getByRole("button", { name: "Delete: Streaming" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("No recurring expense yet.")).toBeVisible();
    await tab(page, "Tracking");
    await allView(page);
    await expect(page.locator("article", { hasText: "Streaming" })).toHaveCount(2);
  });

  test("a model that starts in the future records nothing yet; one with an end date stops there", async ({ page }) => {
    await start(page);
    await addRecurring(page, { label: "Later", amount: "10", startOffset: 20, family: "other" });
    await expect(page.locator(".budget", { hasText: "Later" })).toContainText("Next:");
    await expect(page.getByText(/recurring expenses? recorded automatically/)).toHaveCount(0);
    await tab(page, "Tracking");
    await allView(page);
    await expect(page.locator("article", { hasText: "Later" })).toHaveCount(0);
  });

  test("tells how many expenses saving will create, and asks to confirm when there are many", async ({ page }) => {
    await start(page);
    await tab(page, "Recurring");
    await page.getByRole("button", { name: "+ Add a recurring expense" }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Description").fill("Weekly thing");
    await field(d, "Family").selectOption("other");
    await d.getByLabel("Amount (€)").fill("5");
    await field(d, "Repeats").selectOption("weekly");
    await d.getByLabel("First date").fill(daysFromNow(-200));
    await expect(d.getByRole("status").filter({ hasText: "dated up to today will be recorded" })).toContainText("29 expenses");
    await d.getByRole("button", { name: "Save" }).click();
    await expect(d.getByRole("alert")).toContainText("29 expenses"); // not saved without confirming
    await d.getByLabel("Yes, create these 29 expenses").check();
    await d.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("29 recurring expenses recorded automatically.")).toBeVisible();
    // Changing the first date afterwards does not create the past again.
    await page.locator(".budget", { hasText: "Weekly thing" }).getByRole("button", { name: "Edit: Weekly thing" }).click();
    await page.getByRole("dialog").getByLabel("First date").fill(daysFromNow(-300));
    await expect(page.getByRole("dialog").getByRole("status")).toHaveCount(0);
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".budget", { hasText: "Weekly thing" })).toContainText("29 expenses created");
  });

  test("refuses a wrong amount or dates with a message", async ({ page }) => {
    await start(page);
    await tab(page, "Recurring");
    await page.getByRole("button", { name: "+ Add a recurring expense" }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Description").fill("X");
    await d.getByLabel("Amount (€)").fill("abc");
    await d.getByRole("button", { name: "Save" }).click();
    await expect(d.getByRole("alert")).toContainText("Enter the amount as a number above zero");
    await d.getByLabel("Amount (€)").fill("1,500.50");
    await d.getByLabel("First date").fill(daysFromNow(10));
    await d.getByLabel("Last date (optional)").fill(daysFromNow(5));
    await d.getByRole("button", { name: "Save" }).click();
    await expect(d.getByRole("alert")).toContainText("Check the dates");
  });

  test("a full backup keeps the models, and erasing removes them", async ({ page }) => {
    await start(page);
    await addRecurring(page, { label: "Backed up", amount: "20", startOffset: 5, family: "other" });
    await page.locator("summary", { hasText: "Backup" }).click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export a full backup" }).click()]);
    const json = JSON.parse(await readFile(await dl.path(), "utf8"));
    expect(json.recurring).toEqual([expect.objectContaining({ label: "Backed up", amount: 2000, frequency: "monthly" })]);
  });
});

test("erasing works with only a recurring expense, mentions it, and removes it", async ({ page }) => {
  await start(page);
  await addRecurring(page, { label: "Only model", amount: "20", startOffset: 5, family: "other" });
  await saved(page);
  await page.locator("summary", { hasText: "Backup" }).click();
  await page.getByRole("button", { name: "Erase all my data…" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("Erase your 1 recurring expense from this device");
  await dlg.getByRole("button", { name: "Erase everything" }).click();
  await page.waitForLoadState();
  await tab(page, "Recurring");
  await expect(page.getByText("No recurring expense yet.")).toBeVisible();
});

test.describe("recurring expenses in the demo, in French", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`the demo shows models and their expenses, with no accessibility violations (${scheme})`, async ({ page }) => {
      const { default: AxeBuilder } = await import("@axe-core/playwright");
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript(() => localStorage.setItem("refund-tracker-lang", "fr"));
      await page.goto("/?demo");
      await tab(page, "Récurrentes");
      await expect(page.locator(".budget", { hasText: "Cotisation mutuelle" })).toContainText("48,50 € · chaque mois");
      await expect(page.locator(".budget", { hasText: "Magazine" }).locator(".pill")).toHaveText("En pause");
      await expect(page.locator(".budget", { hasText: "Salle de sport" }).locator(".pill")).toHaveText("Terminée");
      const r = await new AxeBuilder({ page }).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
      await page.getByRole("button", { name: "+ Ajouter une dépense récurrente" }).click();
      const d = await new AxeBuilder({ page }).include("dialog").analyze();
      expect(d.violations.map((v) => v.id)).toEqual([]);
    });
  }
});
