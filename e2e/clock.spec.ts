import { expect, saved, start, test } from "./fixtures";

test("with a clock that is clearly wrong nothing is recorded, the app says why, and all works again once it is right", async ({ page }) => {
  await start(page, { demo: true });
  const card = page.locator("article", { hasText: "Dr Martin" });
  await page.clock.setFixedTime(new Date("2045-03-05T10:00:00Z"));
  // Refused before anything is typed.
  await card.getByRole("button", { name: "Add note" }).click();
  await expect(page.locator(".toast")).toContainText("Not recorded: the clock of this device is wrong");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".banner[role=alert]")).toContainText("This device believes it is");
  await expect(page.locator(".banner[role=alert]")).toContainText("turn on the automatic setting");

  // A form already open when the clock goes wrong keeps what was typed.
  await page.clock.setFixedTime(new Date());
  await page.getByRole("button", { name: "+ New expense" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Description (who, what)").fill("Typed meanwhile");
  await dialog.getByLabel("Amount paid (€)").fill("12");
  await page.clock.setFixedTime(new Date("1970-01-01T10:00:00Z"));
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Not recorded: the clock of this device is wrong");
  await page.clock.setFixedTime(new Date());
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("article", { hasText: "Typed meanwhile" })).toBeVisible();
  await expect(page.getByText("This device believes it is")).toHaveCount(0);
  await saved(page);
});

test("a recurring expense does not create years of expenses while the clock is wrong", async ({ page }) => {
  await start(page, { data: { version: 3, deleted: {}, claims: [], recurring: [{ id: "r", label: "Netflix", category: "other", amount: 1300, frequency: "monthly", start: new Date().toISOString().slice(0, 10), end: "", from: "", paused: false, mod: 1 }] } });
  const all = page.locator("button.chip", { hasText: /^All/ });
  await expect(all).toContainText("1");
  await saved(page);
  await page.clock.setFixedTime(new Date("2045-03-05T10:00:00Z"));
  await page.reload();
  await expect(page.getByText("This device believes it is 05/03/2045")).toBeVisible();
  await expect(all).toContainText(/^All1$/);
});

test("an impossible date cannot be entered", async ({ page }) => {
  await start(page, { demo: true });
  await page.locator("article", { hasText: "Dr Martin" }).getByRole("button", { name: "Edit" }).click();
  const due = page.getByRole("dialog").getByLabel("Expected date").first();
  await due.fill("0026-03-01");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await due.evaluate((e: HTMLInputElement) => e.validity.rangeUnderflow)).toBe(true);
});

test("importing: budgets alone are counted, impossible dates named, and a newer file explained", async ({ page }) => {
  await start(page, { demo: true });
  const file = (o: object) => ({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ version: 3, claims: [], deleted: {}, ...o })) });
  const pick = (o: object) => page.locator("input[type=file]").setInputFiles(file(o));
  await pick({ budgets: [{ id: "b", kind: "monthly", scope: "all", amount: 5000, mod: 5 }] });
  await page.getByRole("dialog").getByRole("button", { name: "Import" }).click();
  await expect(page.locator(".toast")).toHaveText("Backup imported: 1 budget or recurring expense updated");
  await pick({ claims: [{ id: "x", label: "Odd one", category: "other", amount: 100, date: "0026-03-01", items: [], log: [], mod: 5 }] });
  await page.getByRole("dialog").getByRole("button", { name: "Import" }).click();
  await expect(page.locator(".toast")).toHaveText("Backup imported: 1 expense added. 1 expense of the file had an impossible date, corrected or left out, please check: Odd one");
  await pick({ version: 4 });
  await expect(page.locator(".toast")).toContainText("made by a newer version of the app. Reload the app to update it");
});
