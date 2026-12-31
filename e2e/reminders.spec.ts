import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { demoData, expect, saved, start, test } from "./fixtures";

const openMenu = (page: Page) => page.locator("summary", { hasText: "Backup" }).click();
const section = (page: Page) => page.getByRole("group", { name: "Reminders" });

/** Records every notification the app asks the browser to show (the real one cannot be read from a test). */
async function recordNotifications(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __notes: { title: string; body: string }[] };
    w.__notes = [];
    ServiceWorkerRegistration.prototype.showNotification = async function (title: string, o?: NotificationOptions) { w.__notes.push({ title, body: o?.body ?? "" }); };
    // Without a service worker the app falls back to the page's own Notification.
    // Headless Chromium reports "denied" whatever is granted, so the permission is played here too.
    class Fake { constructor(title: string, o?: NotificationOptions) { w.__notes.push({ title, body: o?.body ?? "" }); } static permission = localStorage.getItem("__granted") ? "granted" : "default"; static requestPermission = async () => { localStorage.setItem("__granted", "1"); Fake.permission = "granted"; return "granted"; }; }
    Object.defineProperty(window, "Notification", { value: Fake, configurable: true });
  });
}
const notes = (page: Page) => page.evaluate(() => (window as unknown as { __notes: { title: string; body: string }[] }).__notes);

test.describe("reminders", () => {
  test("exports the dates to a calendar file with generic titles, and descriptions only when asked", async ({ page }) => {
    await start(page, { data: demoData() });
    await openMenu(page);
    const [dl] = await Promise.all([page.waitForEvent("download"), section(page).getByRole("button", { name: "Export dates to a calendar (.ics)" }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^my-expenses-dates-\d{4}-\d{2}-\d{2}\.ics$/);
    const ics = readFileSync(await dl.path(), "utf8");
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("SUMMARY:Last day to return an item");
    expect(ics).toContain("SUMMARY:Last day to send a claim");
    expect(ics).toContain("SUMMARY:Refund expected");
    expect(ics).toContain("BEGIN:VALARM");
    // Nothing from the expenses: no label of the sample data.
    for (const word of ["Coat", "Blood", "Martin", "Glasses"]) expect(ics).not.toContain(word);
    await expect(page.locator(".toast")).toContainText("exported to a calendar file");

    await openMenu(page);
    await section(page).getByLabel("Put the expense descriptions in the events").check();
    const [dl2] = await Promise.all([page.waitForEvent("download"), section(page).getByRole("button", { name: "Export dates to a calendar (.ics)" }).click()]);
    const withLabels = readFileSync(await dl2.path(), "utf8");
    expect(withLabels).toContain("Last day to return an item: Coat\\, online shop");
  });

  test("the service worker brings the app back when a notification is tapped", async ({ request }) => {
    const res = await request.get("/notify-sw.js");
    expect(res.ok()).toBe(true);
    expect(await res.text()).toContain("notificationclick");
    expect(await (await request.get("/sw.js")).text()).toContain("notify-sw.js");
  });

  test("says so when there is no date to export", async ({ page }) => {
    await start(page);
    await openMenu(page);
    await section(page).getByRole("button", { name: "Export dates to a calendar (.ics)" }).click();
    await expect(page.locator(".toast")).toHaveText("No upcoming dates to export (what is overdue is in the To do list).");
  });

  test("notifies once a day with numbers only, after the browser's permission", async ({ page }) => {
    await recordNotifications(page);
    await start(page, { data: demoData() });
    await openMenu(page);
    await section(page).getByLabel("Notify me once a day when I open the app").check();
    await expect.poll(() => notes(page)).toHaveLength(1);
    const n = (await notes(page))[0]!;
    expect(n.title).toBe("My expenses");
    expect(n.body).toMatch(/^To do: \d+ overdue, \d+ to follow up\. Open the app to see them\.$/);
    for (const word of ["Coat", "Blood", "Martin", "Glasses", "Shoes"]) expect(n.body).not.toContain(word);
    await saved(page);
    // Already told today: opening again does not repeat it.
    await page.reload();
    await page.locator(".chip").first().waitFor();
    // The app decides at once, holding this lock until the notification is shown: taking it waits for a decision in progress.
    await page.evaluate(() => navigator.locks.request("mes-depenses-notify", () => undefined));
    expect(await notes(page)).toHaveLength(0);
    await openMenu(page);
    await expect(section(page).getByLabel("Notify me once a day when I open the app")).toBeChecked();
  });

  test("stays off, with an explanation, when the browser refuses", async ({ page, context }) => {
    await context.clearPermissions();
    await page.addInitScript(() => { Notification.requestPermission = async () => "denied"; });
    await start(page, { data: demoData() });
    await openMenu(page);
    await section(page).getByLabel("Notify me once a day when I open the app").click();
    await expect(page.locator(".toast")).toContainText("Notifications are blocked");
    await expect(section(page).getByLabel("Notify me once a day when I open the app")).not.toBeChecked();
  });

  test("is not offered in the demo, and erasing everything forgets the choice", async ({ page }) => {
    await recordNotifications(page);
    await start(page, { data: demoData() });
    await openMenu(page);
    await section(page).getByLabel("Notify me once a day when I open the app").check();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("refund-tracker-reminders"))).toContain('"enabled":true');
    await page.getByRole("button", { name: "Erase all my data" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /erase/i }).last().click();
    await page.locator(".empty").first().waitFor();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("refund-tracker-reminders"))).toBeNull();

    await page.goto("/?demo");
    await page.locator(".card").first().waitFor();
    await openMenu(page);
    await expect(page.getByRole("group", { name: "Reminders" })).toHaveCount(0);
  });
});
