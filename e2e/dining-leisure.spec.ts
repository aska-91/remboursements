import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, saved, start, test } from "./fixtures";

/** The same story in both languages: what the person reads, and types. */
const T = {
  en: {
    views: { tracking: "Tracking", live: "Live", insights: "Insights", history: "History", budgets: "Budgets" },
    newExpense: "+ New expense", family: "Family", label: "Description (who, what)", paid: "Amount paid (€)", sub: "Sub-category (optional)", who: "For (optional)", project: "Campaign or trip (optional)", save: "Save",
    amount: "Amount (€)", add: "Add expense", dining: "Restaurants & cafés", leisure: "Leisure", cafe: "Café", cinema: "Cinema", request: "I have a claim to send myself", noRefund: "No refund expected",
    addBudget: "+ Add a budget", limit: "Limit (€)", over: "over the limit", category: "Category", menu: "Backup", csv: "Export to CSV (spreadsheet)", list: "Export the classified list (CSV)", json: "Export a full backup",
    ready: ["Restaurant", "Café", "Snack / bakery", "Fast food", "Delivery", "Bar"], outings: ["Cinema", "Museum", "Concert / show", "Sport", "Games", "Park / outing"],
    money: (n: string) => `€${n}`, mostly: /^Restaurants & cafés/, all: /^All/,
  },
  fr: {
    views: { tracking: "Suivi", live: "En direct", insights: "Analyses", history: "Historique", budgets: "Budgets" },
    newExpense: "+ Nouvelle dépense", family: "Famille", label: "Libellé (qui, quoi)", paid: "Montant payé (€)", sub: "Sous-catégorie (facultatif)", who: "Pour (facultatif)", project: "Campagne ou voyage (facultatif)", save: "Enregistrer",
    amount: "Montant (€)", add: "Ajouter la dépense", dining: "Restaurants & cafés", leisure: "Loisirs", cafe: "Café", cinema: "Cinéma", request: "J'ai une demande à envoyer moi-même", noRefund: "Sans remboursement",
    addBudget: "+ Ajouter un budget", limit: "Limite (€)", over: "limite dépassée", category: "Catégorie", menu: "Sauvegarde", csv: "Exporter en CSV (tableur)", list: "Exporter la liste classée (CSV)", json: "Exporter une sauvegarde complète",
    ready: ["Restaurant", "Café", "Snack / boulangerie", "Fast-food", "Livraison", "Bar"], outings: ["Cinéma", "Musée", "Concert / spectacle", "Sport", "Jeux", "Parc / sortie"],
    money: (n: string) => `${n.replace(".", ",")}\u00a0€`, mostly: /^Restaurants & cafés/, all: /^Toutes/,
  },
} as const;

const tab = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const field = (d: ReturnType<Page["getByRole"]>, label: string) => d.locator("label.f", { hasText: new RegExp(`^${label}`) }).locator("select").first();
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

for (const lang of ["en", "fr"] as const) {
  const t = T[lang];
  test.describe(`restaurants & cafés, leisure (${lang})`, () => {
    test("by the form and by quick entry, then found in the filters, a budget alert, the statistics, the history and the exports", async ({ page }) => {
      await start(page);
      if (lang === "fr") await page.getByLabel("Language").selectOption("fr");

      // The form: suggestions, optional trip, no refund line and no claim to send.
      await page.getByRole("button", { name: t.newExpense }).click();
      const f = page.getByRole("dialog");
      await field(f, t.family).selectOption({ label: t.dining });
      await expect(f.getByRole("group", { name: /Refund line|Ligne de remboursement/ })).toHaveCount(0);
      await expect(f.getByText(t.request)).toHaveCount(0);
      expect(await f.locator("#subcategory-suggestions option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual([...t.ready]);
      await f.getByLabel(t.label).fill("Chez Paul");
      await f.getByLabel(t.paid).fill("42");
      await f.getByLabel(t.sub).fill("Restaurant");
      await f.getByLabel(t.who).fill("Couple");
      await f.getByLabel(t.project).fill("Rome");
      await f.getByRole("button", { name: t.save, exact: true }).click();
      const card = page.locator("article", { hasText: "Chez Paul" });
      await expect(card.locator(".meta").first()).toContainText(`${t.dining} · Restaurant · Rome · Couple`);
      await expect(card.locator(".pill")).toHaveText(t.noRefund);

      // Quick entry: a coffee, then the cinema with its sub-category.
      await tab(page, t.views.live);
      const scope = page.locator("main select").first();
      const q = page.locator(".quick");
      const quick = async (family: string, amount: string, chip: string) => {
        await scope.selectOption({ label: family });
        await q.getByLabel(t.amount).fill(amount);
        await q.getByRole("button", { name: chip, exact: true }).click();
        await q.getByRole("button", { name: t.add }).click();
      };
      await quick(t.dining, "2.50", t.cafe);
      await expect(page.locator(".tile.main .v")).toHaveText(t.money("44.50"));
      await quick(t.leisure, "24", t.cinema);
      await expect(page.locator(".tile.main .v")).toHaveText(t.money("24.00"));
      for (const s of t.outings) await expect(q.getByRole("button", { name: s, exact: true })).toBeVisible();
      await noOverflow(page);

      // A budget for each: the alert names the one that is passed.
      await tab(page, t.views.budgets);
      for (const [family, limit] of [[t.dining, "40"], [t.leisure, "100"]] as const) {
        await page.getByRole("button", { name: t.addBudget }).click();
        const d = page.getByRole("dialog");
        await field(d, t.family).selectOption({ label: family });
        await d.getByLabel(t.limit).fill(limit);
        await d.getByRole("button", { name: t.save, exact: true }).click();
        await expect(d).toHaveCount(0);
      }
      await expect(page.locator(".budget")).toHaveCount(2);
      await tab(page, t.views.tracking);
      await expect(page.locator(".budget-alerts li")).toHaveCount(1);
      await expect(page.locator(".budget-alerts")).toContainText(t.dining);
      await expect(page.locator(".budget-alerts")).toContainText(t.over);

      // The list: filter by category, and search by the name of the family.
      await page.locator("button.chip", { hasText: t.all }).click();
      await page.getByLabel(t.category, { exact: true }).selectOption({ label: t.dining });
      await expect(page.locator("article")).toHaveCount(2);
      await page.getByLabel(t.category, { exact: true }).selectOption("all");
      await page.getByRole("searchbox").fill(t.leisure);
      await expect(page.locator("article")).toHaveCount(1);
      await page.getByRole("searchbox").fill("");

      // Statistics: each in its own colour, not the one of another family.
      await tab(page, t.views.insights);
      const ring = page.locator(".panel", { has: page.locator("#ins-donut") });
      await expect(ring.getByRole("button", { name: t.mostly })).toContainText("65");
      const colours = await ring.locator(".swatch").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
      expect(colours).toEqual(["rgb(125, 36, 24)", "rgb(26, 58, 156)"]);

      // History: only this family, by sub-category.
      await tab(page, t.views.history);
      await page.locator(".filters-panel select").first().selectOption({ label: t.dining });
      await expect(page.locator(".tl-item")).toHaveCount(2);
      await expect(page.locator("table").first()).toContainText(t.cafe);
      await noOverflow(page);

      // The three files. They survive a reload first.
      await saved(page);
      await page.reload();
      const save = async (button: string) => {
        await page.locator("summary", { hasText: t.menu }).click();
        const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).click()]);
        return readFile(await dl.path(), "utf8");
      };
      for (const button of [t.csv, t.list]) {
        const rows = (await save(button)).trimEnd().split("\r\n").slice(1).map((r) => r.split(";"));
        expect(rows.filter((r) => r.includes(t.dining))).toHaveLength(2);
        expect(rows.filter((r) => r.includes(t.leisure) && r.includes(t.cinema))).toHaveLength(1);
      }
      const json = JSON.parse(await save(t.json));
      expect([json.version, json.claims.map((c: { category: string }) => c.category).sort()]).toEqual([5, ["dining", "dining", "leisure"]]);
    });

    for (const scheme of ["light", "dark"] as const) {
      test(`the demo shows them in the live view, the budgets, the statistics and the history, accessible (${scheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.addInitScript((l) => localStorage.setItem("refund-tracker-lang", l), lang);
        await page.goto("/?demo");
        await page.locator(".card").first().waitFor();
        const check = async () => {
          const r = await new AxeBuilder({ page }).analyze();
          expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
          await noOverflow(page);
        };
        await tab(page, t.views.live);
        for (const family of [t.dining, t.leisure]) {
          await page.locator("main select").first().selectOption({ label: family });
          await expect(page.locator(".tile.main .v")).not.toHaveText(t.money("0.00"));
          await expect(page.locator(".panel", { has: page.locator("#live-budget") }).locator(".pill")).toBeVisible();
          await expect(page.locator("svg.live-chart")).toBeVisible();
          await check();
        }
        await tab(page, t.views.budgets);
        await expect(page.locator(".budget", { hasText: t.dining }).locator(".pill")).toHaveText(lang === "en" ? "Over the limit" : "Limite dépassée");
        await expect(page.locator(".budget", { hasText: t.leisure }).locator(".pill")).toHaveText(lang === "en" ? "Close to the limit" : "Près de la limite");
        await check();
        await tab(page, t.views.insights);
        for (const panel of ["#ins-donut", "#ins-monthly"]) for (const family of [t.dining, t.leisure]) {
          await expect(page.locator(".panel", { has: page.locator(panel) }).getByRole("button", { name: family })).toBeVisible();
        }
        await check();
        await tab(page, t.views.history);
        await page.locator(".filters-panel select").first().selectOption({ label: t.leisure });
        await expect(page.locator(".tl-item").first()).toBeVisible();
      });
    }
  });
}
