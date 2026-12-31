import type { Page } from "@playwright/test";
import { expect, saved, start, test } from "./fixtures";

/** What a person does: click in the field, select what is there, type key by key. */
async function typeIn(page: Page, field: ReturnType<Page["getByLabel"]>, text: string) {
  await field.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
}

const L = {
  en: { add: "Add my first expense", label: "Description (who, what)", amount: "Amount paid (€)", line: "Refund line 1", expected: "Expected amount (€)", save: "Save", invalid: "Enter an amount, for example 12.50", lone: "12.500", unclear: "type 12,500 or 12.50.", group: "12,500", read: "= €12,500.00", spaced: "= €1,250.50", positive: "Enter an amount above zero", received: "Amount received (€)", mark: "Mark received", ok: "OK", paid: "Paid €12.50", got: "€7.05 received of €8.40" },
  fr: { add: "Ajouter ma première dépense", label: "Libellé (qui, quoi)", amount: "Montant payé (€)", line: "Ligne de remboursement 1", expected: "Montant attendu (€)", save: "Enregistrer", invalid: "Indiquez un montant, par exemple 12,50", lone: "12,500", unclear: "tapez 12 500 ou 12,50.", group: "12.500", read: "= 12 500,00 €", spaced: "= 1 250,50 €", positive: "Indiquez un montant supérieur à zéro", received: "Montant reçu (€)", mark: "Marquer reçu", ok: "Valider", paid: "Payé 12,50 €", got: "7,05 € reçus sur 8,40 €" },
} as const;

for (const [lang, locale] of [["en", "en-US"], ["fr", "fr-FR"]] as const) {
  test.describe(`amounts typed in a ${locale} browser`, () => {
    test.use({ locale });
    const t = L[lang];

    test("a comma is a decimal mark in the form and in the receipt", async ({ page }) => {
      await start(page);
      await page.getByRole("button", { name: t.add }).click();
      const f = page.getByRole("dialog");
      await f.getByLabel(t.label).fill("Dr Virgule");
      await typeIn(page, f.getByLabel(t.amount), "12,50");
      await typeIn(page, f.getByLabel(t.line).getByLabel(t.expected), "8,40");
      await f.getByRole("button", { name: t.save, exact: true }).click();
      await expect(f).toBeHidden();
      const card = page.locator("article", { hasText: "Dr Virgule" });
      await expect(card).toContainText(t.paid);
      await card.getByRole("button", { name: t.mark }).first().click();
      const dlg = page.getByRole("dialog");
      await expect(dlg.getByLabel(t.received)).toHaveValue("8.4");
      await typeIn(page, dlg.getByLabel(t.received), "7,05");
      await dlg.getByRole("button", { name: t.ok, exact: true }).click();
      await expect(card.locator(".item").first()).toContainText(t.got);
      // Same amounts once stored and read back.
      await saved(page);
      await page.reload();
      await expect(page.locator("article", { hasText: "Dr Virgule" })).toContainText(t.paid);
    });

    test("the euro sign as a decimal mark is read, and what could be read in two ways is refused", async ({ page }) => {
      await start(page);
      await page.getByRole("button", { name: t.add }).click();
      const f = page.getByRole("dialog");
      await f.getByLabel(t.label).fill("Dr Virgule");
      for (const text of ["12 50", "12,5055"]) {
        await typeIn(page, f.getByLabel(t.amount), text);
        await f.getByRole("button", { name: t.save, exact: true }).click();
        await expect(f.getByRole("alert")).toHaveText(new RegExp(t.invalid));
      }
      await typeIn(page, f.getByLabel(t.amount), "12€50");
      await f.getByRole("button", { name: t.save, exact: true }).click();
      await expect(page.locator("article", { hasText: "Dr Virgule" })).toContainText(t.paid);
    });

    test("thousands are shown as understood while typing, and one digit too many is refused", async ({ page }) => {
      await start(page);
      await page.getByRole("button", { name: t.add }).click();
      const f = page.getByRole("dialog");
      await f.getByLabel(t.label).fill("Dr Virgule");
      const read = f.locator(".amount-read").first();
      await expect(read).toHaveAttribute("aria-live", "polite");
      await expect(read).toHaveText("");
      await typeIn(page, f.getByLabel(t.amount), t.group);
      await expect(read).toHaveText(t.read);
      await typeIn(page, f.getByLabel(t.amount), "1 250,50");
      await expect(read).toHaveText(t.spaced);
      await typeIn(page, f.getByLabel(t.amount), t.lone);
      await expect(read).toHaveText("");
      await f.getByRole("button", { name: t.save, exact: true }).click();
      await expect(f.getByRole("alert")).toContainText(t.unclear);
      await expect(f.getByLabel(t.amount)).toBeFocused();
      await typeIn(page, f.getByLabel(t.amount), "12,50");
      await expect(read).toHaveText("");
      await f.getByRole("button", { name: t.save, exact: true }).click();
      await expect(page.locator("article", { hasText: "Dr Virgule" })).toContainText(t.paid);
    });

    test("what is not an amount is refused, with the reason next to the field", async ({ page }) => {
      await start(page);
      await page.getByRole("button", { name: t.add }).click();
      const f = page.getByRole("dialog");
      await f.getByLabel(t.label).fill("Dr Virgule");
      await typeIn(page, f.getByLabel(t.amount), "12,5,0");
      await typeIn(page, f.getByLabel(t.line).getByLabel(t.expected), "abc");
      await f.getByRole("button", { name: t.save, exact: true }).click();
      await expect(f.getByRole("alert")).toHaveText([new RegExp(t.invalid), new RegExp(t.invalid)]);
      await expect(f.getByLabel(t.amount)).toBeFocused();
      await expect(f.getByLabel(t.amount)).toHaveAttribute("aria-invalid", "true");
      await typeIn(page, f.getByLabel(t.amount), "12.50");
      await typeIn(page, f.getByLabel(t.line).getByLabel(t.expected), "8");
      await expect(f.getByRole("alert")).toHaveCount(0);
      await f.getByRole("button", { name: t.save, exact: true }).click();
      const card = page.locator("article", { hasText: "Dr Virgule" });
      await expect(card).toContainText(t.paid);
      await card.getByRole("button", { name: t.mark }).first().click();
      const dlg = page.getByRole("dialog");
      await typeIn(page, dlg.getByLabel(t.received), "0");
      await dlg.getByRole("button", { name: t.ok, exact: true }).click();
      await expect(dlg.getByRole("alert")).toContainText(t.positive);
      await expect(dlg.getByLabel(t.received)).toBeFocused();
    });
  });
}

test("pasted amounts are read, and the mouse wheel changes nothing", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await start(page);
  for (const [text, shown] of [["1 250,50", "€1,250.50"], ["€12.50", "€12.50"], ["1\u202f250,50\u00a0€", "€1,250.50"]] as const) {
    await page.getByRole("button", { name: "+ New expense" }).click();
    const f = page.getByRole("dialog");
    await f.getByLabel("Description (who, what)").fill(`Pasted ${text.length}`);
    await page.evaluate((s) => navigator.clipboard.writeText(s), text);
    const amount = f.getByLabel("Amount paid (€)");
    await amount.click();
    await page.keyboard.press("ControlOrMeta+v");
    const before = await amount.inputValue();
    await amount.dispatchEvent("wheel", { deltaY: 100 });
    await expect(amount).toHaveValue(before);
    await f.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("article", { hasText: `Pasted ${text.length}` })).toContainText(`Paid ${shown}`);
  }
});

test("the quick entry, the budget and the recurring forms say the same", async ({ page }) => {
  await start(page, { demo: true });
  const check = async (where: ReturnType<Page["locator"]>, field: ReturnType<Page["getByLabel"]>) => {
    await typeIn(page, field, "12,500");
    await expect(where.locator(".amount-read")).toHaveText("= €12,500.00");
    await typeIn(page, field, "12.500");
    await where.locator("button[type=submit]").click();
    await expect(where.getByRole("alert")).toContainText("type 12,500 or 12.50.");
  };
  const tab = (name: string) => page.getByRole("button", { name, exact: true }).first().click();
  await tab("Live");
  await check(page.locator(".quick"), page.locator(".quick").getByLabel("Amount (€)"));
  await tab("Budgets");
  await page.getByRole("button", { name: "+ Add a budget" }).first().click();
  await check(page.getByRole("dialog"), page.getByRole("dialog").getByLabel(/limit/i));
  await page.keyboard.press("Escape");
  await tab("Recurring");
  await page.getByRole("button", { name: "+ Add a recurring expense" }).first().click();
  await page.getByRole("dialog").locator("input").first().fill("Rent");
  await check(page.getByRole("dialog"), page.getByRole("dialog").getByLabel(/amount/i));
});
