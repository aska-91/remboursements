import type { Page } from "@playwright/test";
import { demoData, expect, saved, start, test } from "./fixtures";

const openMenu = (page: Page) => page.locator("summary", { hasText: /Backup|Sauvegarde/ }).click();
const code = (page: Page, label: string) => page.getByLabel(label, { exact: true });

/** Sets the code through the screens, as the user does. */
async function setCode(page: Page, value: string, minutes = "After 5 minutes without use") {
  await openMenu(page);
  await page.getByRole("button", { name: "Set a code…" }).click();
  await code(page, "New code").fill(value);
  await code(page, "Repeat the new code").fill(value);
  await page.locator("label.f", { hasText: "Lock again" }).locator("select").selectOption({ label: minutes });
  await page.getByRole("button", { name: "Set the code", exact: true }).click();
  await expect(page.locator(".toast, [role=status]", { hasText: "Code set" }).first()).toBeVisible();
}

test.describe("code lock", () => {
  test("set a code, lock, nothing of the data is on the page, wrong then right code opens", async ({ page }) => {
    await start(page, { data: demoData() });
    await setCode(page, "pass1234");
    await page.getByRole("button", { name: "Lock now" }).click();
    await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
    // Locked: no expense, no total, no menu — and nothing stored in the page's text.
    const text = await page.locator("body").innerText();
    for (const secret of ["Dr Martin", "Glasses", "Blood test", "Backup"]) expect(text).not.toContain(secret);
    await expect(page.locator(".card")).toHaveCount(0);
    // A wrong code does not open.
    await page.getByLabel("Code", { exact: true }).fill("nope0000");
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Wrong code." })).toBeVisible();
    await expect(page.locator(".card")).toHaveCount(0);
    // The right one does, and the data is all there.
    await page.getByLabel("Code", { exact: true }).fill("pass1234");
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.locator(".chip").first()).toBeVisible();
    await page.locator("button.chip", { hasText: "All" }).click();
    await expect(page.locator(".card", { hasText: "Dr Martin" })).toBeVisible();
  });

  test("a reload while locked stays locked; while unlocked it locks again (nothing is remembered)", async ({ page }) => {
    await start(page, { data: demoData() });
    await setCode(page, "pass1234");
    await saved(page);
    await page.reload();
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
    await page.getByLabel("Code", { exact: true }).fill("pass1234");
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.locator(".chip").first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
  });

  test("three wrong codes make you wait, and the wait survives a reload", async ({ page }) => {
    await start(page, { data: demoData() });
    await setCode(page, "pass1234");
    await page.reload();
    for (let k = 0; k < 3; k++) {
      await page.getByLabel("Code", { exact: true }).fill("bad" + k + "xxx");
      await page.getByRole("button", { name: "Unlock" }).click();
      if (k < 2) await expect(page.getByText("Wrong code.")).toBeVisible();
    }
    await expect(page.getByText(/Too many wrong codes. Try again in \d+ s/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Unlock" })).toBeDisabled();
    await page.reload();
    await expect(page.getByText(/Try again in \d+ s/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Unlock" })).toBeDisabled();
  });

  test("Lock now in one window locks the other window too; a wait is shared between windows", async ({ page, context }) => {
    await start(page, { data: demoData() });
    await setCode(page, "pass1234");
    await saved(page);
    const other = await context.newPage();
    await other.goto("/");
    await other.getByLabel("Code", { exact: true }).fill("pass1234");
    await other.getByRole("button", { name: "Unlock" }).click();
    await expect(other.locator(".chip").first()).toBeVisible();
    await page.getByRole("button", { name: "Lock now" }).click();
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
    await expect(other.getByRole("button", { name: "Unlock" })).toBeVisible();
    // Three wrong codes here: the other window must wait as well, not get fresh tries.
    for (let k = 0; k < 3; k++) {
      await page.getByLabel("Code", { exact: true }).fill("bad" + k + "xxx");
      await page.getByRole("button", { name: "Unlock" }).click();
      await expect(page.getByRole("status").filter({ hasText: /Wrong code|Too many/ })).toBeVisible();
    }
    await other.getByLabel("Code", { exact: true }).fill("pass1234");
    await other.getByRole("button", { name: "Unlock" }).click();
    await expect(other.getByText(/Try again in \d+ s/)).toBeVisible();
    await expect(other.locator(".chip")).toHaveCount(0);
  });

  test("locks by itself after the chosen time without use", async ({ page }) => {
    await page.clock.install();
    await start(page, { data: demoData() });
    await setCode(page, "pass1234", "After 1 minute without use");
    // The clock keeps running while the code is being saved on a slow machine: leave a wide margin below the minute.
    await page.clock.fastForward(10_000);
    await expect(page.locator(".card, .chip").first()).toBeVisible();
    await page.clock.fastForward(70_000);
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
  });

  test("locks while the guide is open; a half-filled expense form gets more time, not forever", async ({ page }) => {
    await page.clock.install();
    await start(page, { data: demoData() });
    await setCode(page, "pass1234", "After 1 minute without use");
    await page.getByRole("button", { name: "Guide", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.clock.fastForward(75_000);
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const unlock = async () => {
      await page.getByLabel("Code", { exact: true }).fill("pass1234");
      await page.getByRole("button", { name: "Unlock" }).click();
      await expect(page.locator(".chip").first()).toBeVisible();
    };
    await unlock();
    // Opened but nothing typed: nothing to lose, it locks.
    await page.getByRole("button", { name: "+ New expense" }).click();
    await page.clock.fastForward(75_000);
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
    await unlock();
    await page.getByRole("button", { name: "+ New expense" }).click();
    await page.getByLabel("Description (who, what)").fill("Half typed");
    await page.clock.fastForward(90_000);
    await expect(page.getByLabel("Description (who, what)")).toHaveValue("Half typed");
    await page.clock.fastForward(120_000);
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();

    // The same for the other forms, here a note; the menu says so.
    await unlock();
    await openMenu(page);
    await expect(page.getByText("A form you have started without saving delays the automatic lock")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Add note" }).first().click();
    await page.getByRole("dialog").getByLabel("Note").fill("Half typed");
    await page.clock.fastForward(90_000);
    await expect(page.getByRole("dialog").getByLabel("Note")).toHaveValue("Half typed");
    await page.clock.fastForward(120_000);
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
  });

  test("change and remove the code; the old one stops working", async ({ page }) => {
    await start(page, { data: demoData() });
    await setCode(page, "pass1234");
    await openMenu(page);
    await page.getByRole("button", { name: "Change the code…" }).click();
    await code(page, "Current code").fill("wrong000");
    await code(page, "New code").fill("other5678");
    await code(page, "Repeat the new code").fill("other5678");
    await page.getByRole("button", { name: "Change the code", exact: true }).click();
    await expect(page.getByText("The current code is wrong.")).toBeVisible();
    await code(page, "Current code").fill("pass1234");
    await page.getByRole("button", { name: "Change the code", exact: true }).click();
    await expect(page.getByText("Code changed")).toBeVisible();
    await page.reload();
    await page.getByLabel("Code", { exact: true }).fill("pass1234");
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByText("Wrong code.")).toBeVisible();
    await page.getByLabel("Code", { exact: true }).fill("other5678");
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.locator(".chip").first()).toBeVisible();
    await openMenu(page);
    await page.getByRole("button", { name: "Remove the code…" }).click();
    await code(page, "Current code").fill("other5678");
    await page.getByRole("button", { name: "Remove the code", exact: true }).click();
    await expect(page.getByText("Code removed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Lock now" })).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".chip").first()).toBeVisible();
  });

  test("mistakes in the form: too short, different codes", async ({ page }) => {
    await start(page);
    await openMenu(page);
    await page.getByRole("button", { name: "Set a code…" }).click();
    await code(page, "New code").fill("123");
    await code(page, "Repeat the new code").fill("123");
    await page.getByRole("button", { name: "Set the code", exact: true }).click();
    await expect(page.getByText("at least 4 characters")).toBeVisible();
    await code(page, "New code").fill("1234");
    await page.getByRole("button", { name: "Set the code", exact: true }).click();
    await expect(page.getByText("The two codes are different.")).toBeVisible();
  });

  test("forgotten code: erasing everything is the way back in, and the app starts empty", async ({ page }) => {
    await start(page, { data: demoData() });
    await setCode(page, "pass1234");
    await saved(page);
    await page.reload();
    await page.getByRole("button", { name: "Forgot your code?" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
    await page.getByRole("button", { name: "Forgot your code?" }).click();
    await page.getByRole("button", { name: "Erase everything and unlock" }).click();
    await expect(page.locator(".empty")).toBeVisible();
    await expect(page.locator(".card")).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".empty")).toBeVisible(); // no lock any more
  });

  test("the demo is never locked, and the screens work in French", async ({ page }) => {
    await start(page, { data: demoData() });
    await setCode(page, "pass1234");
    await page.goto("/?demo");
    await expect(page.locator(".banner.demo")).toBeVisible();
    await expect(page.getByRole("button", { name: "Lock now" })).toHaveCount(0);
    await page.getByRole("button", { name: "Leave the demo" }).first().click();
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
    await page.getByLabel("Code", { exact: true }).fill("pass1234");
    await page.getByRole("button", { name: "Unlock" }).click();
    await page.getByLabel("Language").selectOption("fr");
    await expect(page.getByRole("button", { name: "Verrouiller" })).toBeVisible();
    await page.getByRole("button", { name: "Verrouiller" }).click();
    await expect(page.getByText("L'application est verrouillée")).toBeVisible();
    await page.getByRole("button", { name: "Code oublié ?" }).click();
    await expect(page.getByText("Le code ne peut pas être retrouvé")).toBeVisible();
  });

  test("a code set with an older version opens the app, and its hash is made stronger on the way", async ({ page }) => {
    await start(page, { data: demoData() });
    await page.evaluate(async () => {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("1234"), "PBKDF2", false, ["deriveBits"]);
      const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 200_000, hash: "SHA-256" }, key, 256));
      const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
      localStorage.setItem("refund-tracker-lock", JSON.stringify({ v: 1, salt: b64(salt), hash: b64(bits), iterations: 200_000, autoLockMinutes: 15 }));
    });
    const kept = () => page.evaluate(() => { const l = JSON.parse(localStorage.getItem("refund-tracker-lock")!); return [l.iterations, l.autoLockMinutes]; });
    for (let i = 0; i < 2; i++) { // with the old hash, then with the new one
      await page.reload();
      await page.getByLabel("Code").fill("1234");
      await page.getByRole("button", { name: "Unlock" }).click();
      await expect(page.locator(".card").first()).toBeVisible();
      await expect.poll(kept).toEqual([600_000, 15]);
    }
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`no accessibility violations on the lock screen and the code dialog (${scheme})`, async ({ page }) => {
      const { default: AxeBuilder } = await import("@axe-core/playwright");
      await page.emulateMedia({ colorScheme: scheme });
      await start(page, { data: demoData() });
      await openMenu(page);
      await page.getByRole("button", { name: "Set a code…" }).click();
      const dialog = await new AxeBuilder({ page }).include("dialog").analyze();
      expect(dialog.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await setCode(page, "pass1234");
      await saved(page);
      await page.reload();
      const screen = await new AxeBuilder({ page }).analyze();
      expect(screen.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
    });
  }
});
