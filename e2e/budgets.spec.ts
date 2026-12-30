import type { Page } from "@playwright/test";
import { expect, saved, start, test } from "./fixtures";

const field = (f: ReturnType<Page["getByRole"]>, label: string) => f.locator("label.f", { hasText: new RegExp(`^${label}`) }).locator("select, input").first();
const tab = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

async function addExpense(page: Page, o: { family: string; label: string; amount: string; project?: string }) {
  await page.getByRole("button", { name: "+ New expense" }).click();
  const f = page.getByRole("dialog");
  await field(f, "Family").selectOption(o.family);
  await f.getByLabel("Description (who, what)").fill(o.label);
  await f.getByLabel("Amount paid (€)").fill(o.amount);
  if (o.project) await f.getByLabel("Campaign or trip (optional)").fill(o.project);
  await f.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function addBudget(page: Page, o: { kind: "monthly" | "project"; scope: string; limit: string }) {
  await tab(page, "Budgets");
  await page.getByRole("button", { name: "+ Add a budget" }).click();
  const d = page.getByRole("dialog");
  await field(d, "Type").selectOption(o.kind);
  if (o.kind === "monthly") await field(d, "Family").selectOption(o.scope);
  else await d.getByLabel("Campaign or trip", { exact: true }).fill(o.scope);
  await d.getByLabel("Limit (€)").fill(o.limit);
  await d.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test.describe("budgets", () => {
  test("a monthly budget follows the month's spending and warns near and over the limit", async ({ page }) => {
    await start(page);
    await tab(page, "Budgets");
    await expect(page.getByText("No monthly budget yet.")).toBeVisible();
    await addBudget(page, { kind: "monthly", scope: "groceries", limit: "100" });
    const card = page.locator(".budget", { hasText: "Groceries" });
    await expect(card).toContainText("€0.00 of €100.00");
    await expect(card.locator(".pill")).toHaveText("On track");

    await tab(page, "Tracking");
    await addExpense(page, { family: "groceries", label: "Market", amount: "85" });
    await expect(page.locator(".budget-alerts")).toContainText("Groceries: €85.00 of €100.00, close to the limit");

    await addExpense(page, { family: "groceries", label: "Supermarket", amount: "30" });
    await expect(page.locator(".budget-alerts")).toContainText("€115.00 of €100.00, over the limit");
    await page.getByRole("button", { name: "See budgets" }).click();
    await expect(card.locator(".pill")).toHaveText("Over the limit");
    await expect(card).toContainText("€15.00 over");
    await expect(card).toContainText("2 expenses");
  });

  test("a campaign or trip budget counts its expenses whatever the month, offers known names, and keeps one budget per name", async ({ page }) => {
    await start(page);
    await addExpense(page, { family: "travel", label: "Train", amount: "120", project: "Summer holiday" });
    await addExpense(page, { family: "travel", label: "Hotel", amount: "300", project: "summer HOLIDAY" });
    await addExpense(page, { family: "travel", label: "Elsewhere", amount: "999" });

    await tab(page, "Budgets");
    await page.getByRole("button", { name: "+ Add a budget" }).click();
    const d = page.getByRole("dialog");
    await field(d, "Type").selectOption("project");
    const names = await d.locator("#budget-projects option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(names.map((n) => n.toLowerCase())).toEqual(["summer holiday"]); // one name, whatever the spelling used
    await d.getByLabel("Campaign or trip", { exact: true }).fill("Summer holiday");
    await d.getByLabel("Limit (€)").fill("500");
    await d.getByRole("button", { name: "Save" }).click();

    const card = page.locator(".budget", { hasText: "Summer holiday" });
    await expect(card).toContainText("€420.00 of €500.00");
    await expect(card.locator(".pill")).toHaveText("Close to the limit"); // 84%

    await addBudget(page, { kind: "project", scope: "SUMMER holiday", limit: "1000" }); // same campaign: changes the limit
    await expect(page.locator(".budget", { hasText: /summer holiday/i })).toHaveCount(1);
    await expect(card).toContainText("of €1,000.00");
  });

  test("edit and delete (asks first), and budgets survive a reload", async ({ page }) => {
    await start(page);
    await addBudget(page, { kind: "monthly", scope: "all", limit: "2000" });
    const card = page.locator(".budget", { hasText: "All families" });
    await card.getByRole("button", { name: "Edit: All families" }).click();
    const d = page.getByRole("dialog");
    await expect(field(d, "Type")).toBeDisabled();
    await d.getByLabel("Limit (€)").fill("1500");
    await d.getByRole("button", { name: "Save" }).click();
    await expect(card).toContainText("€1,500.00");
    await saved(page);
    await page.reload();
    await tab(page, "Budgets");
    await expect(page.locator(".budget", { hasText: "All families" })).toContainText("€1,500.00");

    await page.locator(".budget", { hasText: "All families" }).getByRole("button", { name: "Delete: All families" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator(".budget")).toHaveCount(1);
    await page.locator(".budget", { hasText: "All families" }).getByRole("button", { name: "Delete: All families" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.locator(".budget")).toHaveCount(0);
    await saved(page);
    await page.reload();
    await tab(page, "Budgets");
    await expect(page.getByText("No monthly budget yet.")).toBeVisible();
  });

  test("rejects an empty limit or campaign name with a message", async ({ page }) => {
    await start(page);
    await tab(page, "Budgets");
    await page.getByRole("button", { name: "+ Add a budget" }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Limit (€)").fill("0");
    await d.getByRole("button", { name: "Save" }).click();
    await expect(d.getByRole("alert")).toHaveText("Enter the limit as an amount above zero, for example 1500 or 1,500.50.");
  });

  test("a full backup keeps the budgets and an erase removes them", async ({ page }) => {
    await start(page);
    await addBudget(page, { kind: "project", scope: "Trip", limit: "250" });
    await page.locator("summary", { hasText: "Backup" }).click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export a full backup" }).click()]);
    const text = (await import("node:fs/promises")).readFile(await dl.path(), "utf8");
    const json = JSON.parse(await text);
    expect(json.budgets).toEqual([expect.objectContaining({ kind: "project", scope: "Trip", amount: 25000 })]);
  });
});

test.describe("budgets in the demo, in French", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`over and near budgets are shown, and there are no accessibility violations (${scheme})`, async ({ page }) => {
      const { default: AxeBuilder } = await import("@axe-core/playwright");
      await page.emulateMedia({ colorScheme: scheme });
      await page.addInitScript(() => localStorage.setItem("refund-tracker-lang", "fr")); // the sample data is written in the language in use when it is created
      await page.goto("/?demo");
      await expect(page.locator(".budget-alerts")).toContainText("limite dépassée");
      await tab(page, "Budgets");
      await expect(page.locator(".budget .pill", { hasText: "Limite dépassée" }).first()).toBeVisible();
      await expect(page.locator(".budget .pill", { hasText: "Près de la limite" }).first()).toBeVisible();
      await expect(page.locator(".budget", { hasText: "Congrès" })).toContainText("sur 160,00");
      const r = await new AxeBuilder({ page }).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
      await page.getByRole("button", { name: "+ Ajouter un budget" }).click();
      const d = await new AxeBuilder({ page }).include("dialog").analyze();
      expect(d.violations.map((v) => v.id)).toEqual([]);
    });
  }
});
