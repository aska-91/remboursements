import type { Page } from "@playwright/test";
import { expect, saved, start, test, ymd } from "./fixtures";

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
  await pick({ version: 6 });
  await expect(page.locator(".toast")).toContainText("made by a newer version of the app. Reload the app to update it");
});

const WRONG = new Date("2045-03-05T10:00:00Z");
const refused = "Not recorded: the clock of this device is wrong";

test("a small window open when the clock goes wrong stays open, says why, and saves what was typed once the clock is right", async ({ page }) => {
  await start(page, { demo: true });
  const dialog = page.getByRole("dialog");
  /** Saves with a wrong clock, then with the right one. */
  const twice = async (button: string, kept: () => Promise<void>) => {
    await page.clock.setFixedTime(WRONG);
    await dialog.getByRole("button", { name: button, exact: true }).click();
    const alert = dialog.getByRole("alert");
    await expect(alert).toContainText(refused);
    // Refused again with the same words: the message is a new element, which a screen reader says again.
    await alert.evaluate((e) => { e.dataset.before = ""; });
    await dialog.getByRole("button", { name: button, exact: true }).click();
    await expect(alert).toContainText(refused);
    await expect(alert).not.toHaveAttribute("data-before", /.*/);
    await kept();
    await page.clock.setFixedTime(new Date());
    await dialog.getByRole("button", { name: button, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await saved(page);
  };
  const card = page.locator("article", { hasText: "Dr Martin" });
  await card.getByRole("button", { name: "Add note" }).click();
  await dialog.getByLabel("Note").fill("Called the clinic");
  await twice("Add", () => expect(dialog.getByLabel("Note")).toHaveValue("Called the clinic"));

  await card.getByRole("button", { name: "Mark received" }).first().click();
  await dialog.getByLabel("Amount received (€)").fill("4.20");
  await twice("OK", () => expect(dialog.getByLabel("Amount received (€)")).toHaveValue("4.20"));
  await expect(card).toContainText("€4.20");

  await page.getByRole("button", { name: "Budgets", exact: true }).click();
  await page.getByRole("button", { name: "+ Add a budget" }).first().click();
  await dialog.locator("input[inputmode=decimal]").fill("321");
  await twice("Save", async () => {
    await expect(dialog.locator("input[inputmode=decimal]")).toHaveValue("321");
    await expect(dialog.locator("[aria-invalid]")).toHaveCount(0); // the entry is not what is wrong
  });
  await expect(page.getByRole("main")).toContainText("€321.00");

  await page.getByRole("button", { name: "Recurring", exact: true }).click();
  await page.getByRole("button", { name: "+ Add a recurring expense" }).first().click();
  await dialog.locator("input[data-autofocus]").fill("Streaming");
  await dialog.locator("input[inputmode=decimal]").fill("9");
  await twice("Save", () => expect(dialog.locator("input[data-autofocus]")).toHaveValue("Streaming"));
  await expect(page.getByRole("main")).toContainText("Streaming");
});

test("the quick entry says that the clock is wrong, not the amount, and keeps it", async ({ page }) => {
  await start(page, { demo: true });
  await page.getByRole("button", { name: "Live", exact: true }).click();
  const q = page.locator(".quick");
  await q.getByLabel("Amount (€)").fill("8");
  await page.clock.setFixedTime(WRONG);
  await q.getByRole("button", { name: "Add expense" }).click();
  await expect(q.getByRole("alert")).toContainText(refused);
  await q.getByRole("alert").evaluate((e) => { e.dataset.before = ""; });
  await q.getByRole("button", { name: "Add expense" }).click();
  await expect(q.getByRole("alert")).toContainText(refused);
  await expect(q.getByRole("alert")).not.toHaveAttribute("data-before", /.*/);
  await expect(q.getByLabel("Amount (€)")).toHaveValue("8");
  await expect(q.getByLabel("Amount (€)")).not.toHaveAttribute("aria-invalid", /.*/);
  await page.clock.setFixedTime(new Date());
  await q.getByRole("button", { name: "Add expense" }).click();
  await expect(q.getByRole("status")).toContainText("€8.00 added");
  await saved(page);
});

test("a clock right although far ahead (an app left alone for years) can be vouched for, for this session", async ({ page }) => {
  await start(page, { demo: true });
  await page.clock.setFixedTime(WRONG);
  await page.reload();
  const trust = page.getByRole("button", { name: "My clock is right, continue" });
  await trust.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("05/03/2045");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(trust).toBeVisible(); // nothing accepted yet
  await trust.click();
  await dialog.getByRole("button", { name: "The date is right" }).click();
  await expect(page.getByText("This device believes it is")).toHaveCount(0);
  // Without anything recorded, it is asked again at the next start.
  await page.reload();
  await trust.click();
  await dialog.getByRole("button", { name: "The date is right" }).click();
  await page.locator("article", { hasText: "Dr Martin" }).getByRole("button", { name: "Add note" }).click();
  await dialog.getByLabel("Note").fill("years later");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await saved(page);
  await page.reload();
  await expect(page.locator("article").first()).toBeVisible();
  await expect(trust).toHaveCount(0);
  // An impossible date cannot be vouched for.
  await page.clock.setFixedTime(new Date("1970-01-01T10:00:00Z"));
  await page.reload();
  await expect(page.getByText("This device believes it is")).toBeVisible();
  await expect(trust).toHaveCount(0);
});

const weekly = (start: string) => ({ version: 3, deleted: {}, claims: [], recurring: [{ id: "r", label: "Cleaning", category: "other", amount: 1300, frequency: "weekly", start, end: "", from: "", paused: false, mod: 1 }] });
const all = (page: Page) => page.locator("button.chip", { hasText: /^All/ }).locator(".c");

test("the clock is put right while the app stays on the screen: the first press does not create years of expenses", async ({ page }) => {
  await start(page, { data: weekly(ymd(0)) });
  await expect(all(page)).toHaveText("1");
  await saved(page);
  await page.clock.setFixedTime(WRONG);
  await page.reload();
  await expect(page.getByText("This device believes it is 05/03/2045")).toBeVisible();
  // Right again, without leaving the page: nothing tells the app until something is pressed.
  await page.clock.setFixedTime(new Date());
  await page.getByRole("button", { name: "+ New expense" }).click();
  await expect(page.getByText("This device believes it is")).toHaveCount(0);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(all(page)).toHaveText("1");

  // The same for a recurring expense being typed: the number announced is the one of the right day.
  await page.getByRole("button", { name: "Recurring", exact: true }).click();
  await page.getByRole("button", { name: "+ Add a recurring expense" }).first().click();
  await dialog.locator("input[data-autofocus]").fill("Streaming");
  await dialog.locator("input[inputmode=decimal]").fill("9");
  await dialog.getByLabel("First date").fill(ymd(-100));
  await page.clock.setFixedTime(WRONG);
  await dialog.locator("input[inputmode=decimal]").fill("10"); // drawn again with the wrong date
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText(refused);
  await page.clock.setFixedTime(new Date());
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await saved(page);
  await page.getByRole("button", { name: "Tracking", exact: true }).click();
  await expect(all(page)).toHaveText("5"); // the first one, and four months of streaming
  await page.reload();
  await expect(all(page)).toHaveText("5");
});

test("vouching for the clock says how many recurring expenses follow, and these do not vouch for it at the next start", async ({ page }) => {
  await start(page, { data: weekly(ymd(-1)) });
  await expect(all(page)).toHaveText("1");
  await saved(page);
  await page.clock.setFixedTime(WRONG);
  await page.reload();
  const trust = page.getByRole("button", { name: "My clock is right, continue" });
  await trust.click();
  const dialog = page.getByRole("dialog");
  const said = (await dialog.innerText()).match(/(\d+) recurring expenses dated up to that day will be created at once/);
  expect(Number(said?.[1])).toBe(400);
  await dialog.getByRole("button", { name: "The date is right" }).click();
  await expect(all(page)).toHaveText("401");
  await saved(page);
  await page.reload();
  await expect(trust).toBeVisible();
  await expect(all(page)).toHaveText("401");
});

test("a paused recurring expense taken up again just after the clock was put right does not create years of expenses", async ({ page }) => {
  const data = weekly(ymd(-60));
  Object.assign(data.recurring[0]!, { paused: true, from: ymd(-60) });
  await start(page, { data });
  await expect(all(page)).toHaveText("0");
  await page.clock.setFixedTime(WRONG);
  await page.reload();
  await page.getByRole("button", { name: "Recurring", exact: true }).click();
  await page.clock.setFixedTime(new Date());
  await page.getByRole("button", { name: "Resume: Cleaning" }).click();
  await expect(page.getByRole("button", { name: "Pause: Cleaning" })).toBeVisible();
  await saved(page);
  await page.getByRole("button", { name: "Tracking", exact: true }).click();
  const n = Number(await all(page).innerText());
  expect(n).toBeLessThanOrEqual(1); // today's, if today is one of its days
  await page.reload();
  await expect(all(page)).toHaveText(String(n));
});

const DAY = 86_400_000;
/** Everything the device holds about the expenses. */
const onDevice = (page: Page) =>
  page.evaluate(() => new Promise<{ label: string; mod: number; log: { t: number }[] }[]>((done) => {
    const q = indexedDB.open("refund-tracker");
    q.onsuccess = () => { const all = q.result.transaction("claims").objectStore("claims").getAll(); all.onsuccess = () => { q.result.close(); done(all.result); }; };
  }));

test("files exported just after the clock was put right have the right date, inside and out", async ({ page }) => {
  await start(page, { demo: true });
  // Two years fast: possible, so an expense is changed with that date.
  await page.clock.setFixedTime(new Date(Date.now() + 730 * DAY));
  await page.reload();
  await page.locator("article", { hasText: "Dr Martin" }).getByRole("button", { name: "Add note" }).click();
  await page.getByRole("dialog").getByLabel("Note").fill("fast");
  await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await saved(page);
  await page.clock.setFixedTime(new Date());
  const menu = page.locator("summary", { hasText: "Backup" });
  const get = async (button: string) => {
    await menu.click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).click()]);
    const chunks: Buffer[] = [];
    for await (const c of await file.createReadStream()) chunks.push(c as Buffer);
    return { name: file.suggestedFilename(), text: Buffer.concat(chunks).toString() };
  };
  const json = await get("Export a full backup"); // the very first gesture
  expect(json.name).toContain(ymd(0));
  const limit = Date.now() + 365 * DAY;
  const times = (claims: { log: { t: number }[]; mod: number }[]) => claims.flatMap((c) => [c.mod, ...c.log.map((l) => l.t)]);
  expect(Math.max(...times(JSON.parse(json.text).claims))).toBeLessThan(limit);
  await saved(page);
  expect(Math.max(...times(await onDevice(page)))).toBeLessThan(limit); // the same as in the file
});

test("the date in the names of the other files is the one of the moment, not the one on the screen", async ({ page }) => {
  await start(page, { demo: true });
  await page.clock.setFixedTime(new Date(Date.now() + 730 * DAY));
  await page.reload();
  await expect(page.locator("article").first()).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();
  await page.clock.setFixedTime(new Date());
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /CSV/ }).first().click()]);
  expect(file.suggestedFilename()).toContain(ymd(0));
});

test("a file chosen before the clock was put right is read again when the import is accepted", async ({ page }) => {
  await start(page, { demo: true });
  const fast = Date.now() + 730 * DAY;
  await page.clock.setFixedTime(new Date(fast));
  await page.reload();
  await page.locator("input[type=file]").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ version: 3, deleted: {}, claims: [
    { id: "x", label: "From the file", category: "other", amount: 100, date: ymd(0), items: [], mod: fast, log: [{ t: fast, text: "Expense created" }] },
  ] })) });
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.clock.setFixedTime(new Date());
  await page.getByRole("dialog").getByRole("button", { name: "Import" }).click();
  await expect(page.locator(".toast")).toContainText("1 expense added");
  await saved(page);
  const x = (await onDevice(page)).find((c) => c.label === "From the file")!;
  expect(Math.max(x.mod, x.log[0]!.t)).toBeLessThan(Date.now() + 365 * DAY);
});
