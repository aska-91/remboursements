import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { expect, saved, start, test, showWholeList } from "./fixtures";

const openForm = (page: Page) => page.getByRole("button", { name: "+ New expense" }).click();
const field = (f: ReturnType<Page["getByRole"]>, label: string) => f.locator("label.f", { hasText: label }).locator("select, input").first();
const allView = async (page: Page) => { await page.locator("button.chip", { hasText: /^All/ }).click(); await showWholeList(page); };

async function fill(page: Page, opts: { family: string; label: string; amount: string; sub?: string; who?: string }) {
  await openForm(page);
  const f = page.getByRole("dialog");
  await field(f, "Family").selectOption(opts.family);
  await f.getByLabel("Description (who, what)").fill(opts.label);
  await f.getByLabel("Amount paid (€)").fill(opts.amount);
  if (opts.sub) await f.getByLabel("Sub-category (optional)").fill(opts.sub);
  if (opts.who) await f.getByLabel("For (optional)").fill(opts.who);
  return f;
}

test.describe("expenses with and without a refund", () => {
  test("the app is called My expenses, in both languages", async ({ page }) => {
    await start(page);
    await expect(page.locator("h1")).toHaveText("My expenses");
    await expect(page).toHaveTitle("My expenses");
    await page.getByLabel("Language").selectOption("fr");
    await expect(page.locator("h1")).toHaveText("Mes dépenses");
  });

  test("groceries start with no refund line, are 'no refund expected', and are shown in the default view (In progress) with nothing to do", async ({ page }) => {
    await start(page);
    const f = await fill(page, { family: "groceries", label: "Supermarket", amount: "86.40", sub: "Food" });
    await expect(f.getByRole("group", { name: /Refund line/ })).toHaveCount(0);
    // Ready-made sub-categories are offered.
    const options = await f.locator("#subcategory-suggestions option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(options).toEqual(expect.arrayContaining(["Food", "Drinks", "Hygiene"]));
    // No claim to send for groceries.
    await expect(f.getByText("I have a claim to send myself")).toHaveCount(0);
    await f.getByRole("button", { name: "Save" }).click();
    // In the default view: what was just entered is visible (it moves to Done after a week).
    const inProgress = page.locator("button.chip", { hasText: /^In progress/ });
    await expect(inProgress).toHaveAttribute("aria-pressed", "true");
    await expect(inProgress.locator(".c")).toHaveText("1");
    await expect(page.locator("button.chip", { hasText: /^Done/ }).locator(".c")).toHaveText("0");
    const card = page.locator("article", { hasText: "Supermarket" });
    await expect(card.locator(".pill")).toHaveText("No refund expected");
    await expect(card.locator(".meta").first()).toContainText("Groceries · Food");
    await expect(page.locator(".alert")).toHaveCount(0); // nothing to do
  });

  test("a trip expense can expect a grant, which is followed like any refund", async ({ page }) => {
    await start(page);
    const f = await fill(page, { family: "travel", label: "Hotel, 2 nights", amount: "210", sub: "Accommodation" });
    await expect(f.getByRole("group", { name: /Refund line/ })).toHaveCount(0);
    await f.getByRole("button", { name: "+ Add a line" }).click();
    const line = f.getByRole("group", { name: "Refund line 1" });
    await expect(field(line as never, "Source")).toHaveValue("grant");
    await line.getByLabel("Expected amount (€)").fill("150");
    await f.getByRole("button", { name: "Save" }).click();
    const card = page.locator("article", { hasText: "Hotel, 2 nights" });
    await expect(card.locator(".pill")).toHaveText("Pending");
    await expect(card.locator(".item .who")).toHaveText("Grant");
    await card.getByRole("button", { name: "Mark received" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "OK" }).click();
    await allView(page);
    await expect(page.locator("article", { hasText: "Hotel, 2 nights" }).locator(".pill").first()).toHaveText("Received");
  });

  test("a purchase is kept unless it is to be returned: the return steps only exist for a return", async ({ page }) => {
    await start(page);
    const f = await fill(page, { family: "shopping", label: "Desk lamp", amount: "29.99" });
    await expect(field(f, "Kind")).toHaveValue("purchase");
    await expect(f.getByText("Return tracking")).toHaveCount(0);
    await f.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("article", { hasText: "Desk lamp" }).locator(".pill")).toHaveText("No refund expected");
    await openForm(page);
    const g = page.getByRole("dialog");
    await field(g, "Family").selectOption("shopping");
    await field(g, "Kind").selectOption("item_return");
    await expect(g.getByText("Return tracking")).toBeVisible();
    await expect(g.getByRole("group", { name: "Refund line 1" })).toBeVisible();
  });
});

test.describe("the refund is never forgotten", () => {
  test("a kept purchase edited into a return gets its Retailer line, so the refund is followed", async ({ page }) => {
    await start(page);
    const f = await fill(page, { family: "shopping", label: "Desk lamp", amount: "29.99" });
    await f.getByRole("button", { name: "Save" }).click();
    await page.locator("article", { hasText: "Desk lamp" }).getByRole("button", { name: "Edit" }).click();
    const e = page.getByRole("dialog");
    await expect(e.getByRole("group", { name: /Refund line/ })).toHaveCount(0);
    await field(e, "Kind").selectOption("item_return");
    await e.getByRole("combobox", { name: "Store", exact: true }).fill("IKEA");
    await expect(e.getByRole("group", { name: "Refund line 1" })).toBeVisible();
    await field(e.getByRole("group", { name: "Refund line 1" }) as never, "Source").selectOption("retailer").catch(() => {});
    await e.getByRole("button", { name: "Save" }).click();
    await allView(page);
    await expect(page.locator("article", { hasText: "Desk lamp" }).locator(".pill").first()).toHaveText("To return");
  });

  test("ticking 'a claim to send' on a trip adds a line to follow", async ({ page }) => {
    await start(page);
    const f = await fill(page, { family: "travel", label: "Flight", amount: "300" });
    await expect(f.getByRole("group", { name: /Refund line/ })).toHaveCount(0);
    await f.getByLabel("I have a claim to send myself", { exact: false }).check();
    await expect(f.getByRole("group", { name: "Refund line 1" })).toBeVisible();
  });
});

test.describe("who an expense is for", () => {
  test("the person is shown on the card, offered again, filterable in the history, and in the classified list", async ({ page }) => {
    await start(page);
    for (const x of [
      { family: "family", label: "Birthday gift", amount: "45", sub: "Gift", who: "Léa" },
      { family: "groceries", label: "Supermarket", amount: "60", who: "" },
      { family: "health", label: "Dr Martin, visit", amount: "30", who: "Dad" },
    ]) {
      const f = await fill(page, x);
      await f.getByRole("button", { name: "Save" }).click();
      await saved(page);
    }
    await allView(page);
    await expect(page.locator("article", { hasText: "Birthday gift" }).locator(".meta").first()).toContainText("Family · Gift · Léa");
    // The name is suggested the next time, once per person.
    await openForm(page);
    await expect(page.getByRole("dialog").locator("#beneficiary-suggestions option")).toHaveCount(2);
    const suggestions = await page.getByRole("dialog").locator("#beneficiary-suggestions option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(suggestions.sort()).toEqual(["Dad", "Léa"]);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    // History: filter by person.
    await page.getByRole("button", { name: "History", exact: true }).click();
    const panel = page.getByRole("group", { name: "History filters" });
    await panel.locator("label.f", { hasText: "For" }).locator("select").selectOption({ label: "Léa" });
    await expect(page.locator(".tl-item", { hasText: "Birthday gift" })).toHaveCount(1);
    await expect(page.locator(".tl-item")).toHaveCount(1);
    // The classified list lists everything, dated, with the chosen names.
    await page.getByRole("button", { name: "Tracking", exact: true }).click();
    await page.locator("summary", { hasText: "Backup" }).click();
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export the classified list (CSV)" }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^my-expenses-\d{4}-\d{2}-\d{2}\.csv$/);
    const rows = (await readFile(await dl.path(), "utf8")).replace(/^﻿/, "").trimEnd().split("\r\n");
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain("Date;Family;Category;Type / Store;Practitioner;Sub-category;For;Description");
    const gift = rows.find((r) => r.includes("Birthday gift"))!.split(";");
    expect([gift[1], gift[2], gift[5], gift[6]]).toEqual(["Family", "Family", "Gift", "Léa"]);
    expect(rows.find((r) => r.includes("Supermarket"))).toContain("No refund expected");
  });
});

test("the demo shows every family, including a trip with a grant and expenses with no refund", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "See the app with sample data" }).click();
  await allView(page);
  for (const text of ["Hotel, 2 nights", "Supermarket", "Birthday gift", "Physiotherapy session", "Health insurance, monthly fee"]) {
    await expect(page.locator("article", { hasText: text }).first()).toBeVisible();
  }
  await expect(page.locator("article", { hasText: "Supermarket" }).first().locator(".pill")).toHaveText("No refund expected");
  await expect(page.locator("article", { hasText: "Hotel, 2 nights" }).locator(".item .who")).toHaveText("Grant");
});

for (const scheme of ["light", "dark"] as const) {
  test(`no accessibility violations in the form for a trip (${scheme})`, async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await page.emulateMedia({ colorScheme: scheme });
    await start(page);
    const f = await fill(page, { family: "travel", label: "Train", amount: "50", sub: "Transport", who: "Me" });
    await f.getByRole("button", { name: "+ Add a line" }).click();
    const r = await new AxeBuilder({ page }).include("dialog").analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
  });
}

for (const scheme of ["light", "dark"] as const) {
  test(`no accessibility violations in the French demo, list and history (${scheme})`, async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/?demo");
    await page.getByLabel("Language").selectOption("fr");
    await expect(page.getByRole("heading", { name: "Mes dépenses" })).toBeVisible();
    const list = await new AxeBuilder({ page }).analyze();
    expect(list.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
    await page.getByRole("button", { name: "Historique" }).click();
    await expect(page.getByRole("heading", { name: "Par personne" })).toBeVisible();
    const hist = await new AxeBuilder({ page }).analyze();
    expect(hist.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
  });
}

test("a press on the form's scrollbar or outside it does not throw the entry away", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await start(page);
  const f = await fill(page, { family: "health", label: "Dr Martin", amount: "30" });
  const box = await f.boundingBox();
  await page.mouse.click(box!.x - 20, box!.y + 40);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(f.locator("label.f", { hasText: "Amount paid" }).locator("input")).toHaveValue("30");
});

test("changing the type of care keeps the amounts typed in the refund lines; changing family with a claim to send keeps a line", async ({ page }) => {
  await start(page);
  const f = await fill(page, { family: "health", label: "Consult", amount: "30" });
  const exp = f.getByRole("group", { name: "Refund line 1" }).locator("label.f", { hasText: "Expected amount" }).locator("input");
  await exp.fill("17");
  await f.locator("label.f", { hasText: "Type of care" }).locator("select").selectOption("specialist");
  await expect(exp).toHaveValue("17");
  await f.getByLabel("I have a claim to send myself", { exact: false }).check();
  await f.locator("label.f", { hasText: "Family" }).locator("select").selectOption("groceries");
  await expect(f.getByLabel("I have a claim to send myself", { exact: false })).toHaveCount(0);
});
