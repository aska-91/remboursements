import type { Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { expect, saved, start, test, ymd } from "./fixtures";

const claims = (...list: unknown[]) => ({ v: 2, deleted: {}, claims: list });
const visit = (id: string, label: string, day = -3) => ({ id, date: ymd(day), label, cat: "Médecin généraliste", amount: 30, log: [], mod: 1, items: [{ id: `${id}1`, source: "Mutuelle", expected: 20, due: ymd(9) }] });
const card = (page: Page, label: string) => page.locator("article", { hasText: label });
const openMenu = (page: Page) => page.locator("summary", { hasText: "Backup" }).click();

async function correctAmount(page: Page, label: string, amount: string) {
  await card(page, label).getByRole("button", { name: "Edit" }).click();
  await page.getByRole("dialog").getByLabel("Amount paid (€)").fill(amount);
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await saved(page);
}

test("importing a file changed on another device: both changes are kept, and a conflict is named", async ({ page }, info) => {
  await start(page, { data: claims(visit("a", "Dr Martin"), visit("b", "Dr Petit")) });
  await openMenu(page);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export a full backup" }).click()]);
  // The other device: the amount of one expense corrected, a payment on the other.
  const doc = JSON.parse(await readFile(await dl.path(), "utf8"));
  const t = Date.now() + 60_000;
  const by = (id: string) => doc.claims.find((c: { id: string }) => c.id === id);
  Object.assign(by("a"), { amount: 1000, mod: t, log: [{ t, text: "Expense edited" }] });
  Object.assign(by("b").items[0], { received: 2000, receivedDate: ymd(0) });
  Object.assign(by("b"), { mod: t, log: [{ t, text: `Received €20.00 from Mutuelle on 01/01/2026` }] });
  const file = info.outputPath("other.json");
  await writeFile(file, JSON.stringify(doc));
  // This one: both amounts corrected.
  await correctAmount(page, "Dr Martin", "40");
  await correctAmount(page, "Dr Petit", "35");

  await openMenu(page);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Import a backup" }).click()]);
  await chooser.setFiles(file);
  await expect(page.getByRole("dialog")).toContainText("the most recent change wins");
  await page.getByRole("dialog").getByRole("button", { name: "Import" }).click();
  await expect(page.locator(".toast")).toHaveText("Backup imported: 2 updated. 1 expense was edited on both devices, please check: Dr Martin");
  await page.getByRole("button", { name: /^All/ }).click();
  await expect(card(page, "Dr Petit")).toContainText("Paid €35.00");
  await expect(card(page, "Dr Petit").locator(".pill").first()).toHaveText("Received");
  await expect(card(page, "Dr Martin")).toContainText("Paid €10.00");
});

test("after a deletion the focus goes to the next card, then to the list", async ({ page }) => {
  await start(page, { data: claims(visit("a", "First", -1), visit("b", "Second", -2), visit("c", "Third", -4)) });
  const remove = async (label: string) => {
    await card(page, label).getByRole("button", { name: "Delete" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").getByRole("button", { name: "Delete for good" }).focus();
    await page.keyboard.press("Enter");
    await expect(card(page, label)).toHaveCount(0);
  };
  const titles = await page.locator(".card .title").allTextContents();
  await remove(titles[1]!);
  await expect(page.locator(".card .title", { hasText: titles[2]! })).toBeFocused();
  await remove(titles[2]!); // the last one: the card before it
  await expect(page.locator(".card .title", { hasText: titles[0]! })).toBeFocused();
  await remove(titles[0]!);
  await expect(page.locator(".list-section")).toBeFocused();
});

test("an expense open here and deleted in another window: the form closes and says why", async ({ page, context }) => {
  await start(page, { data: claims(visit("a", "Dr Martin"), visit("b", "Dr Petit")) });
  const other = await context.newPage();
  await other.goto("/");
  await card(other, "Dr Martin").waitFor();
  await card(page, "Dr Martin").getByRole("button", { name: "Edit" }).click();
  await page.getByRole("dialog").getByLabel("Amount paid (€)").fill("44");
  await card(other, "Dr Martin").getByRole("button", { name: "Delete" }).click();
  await other.getByRole("dialog").getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".toast")).toHaveText("This was deleted in another window: the form was closed.");
  // Nothing is left in the way: another dialog opens normally.
  await card(page, "Dr Petit").getByRole("button", { name: "Add note" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});
