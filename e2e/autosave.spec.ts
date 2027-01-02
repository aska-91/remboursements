import type { Page } from "@playwright/test";
import { expect, saved, start, test } from "./fixtures";

/** Replaces the native file picker with a file in the browser's private file system (same API). */
async function fakePicker(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { showSaveFilePicker: () => Promise<FileSystemFileHandle>; showOpenFilePicker: () => Promise<FileSystemFileHandle[]> };
    const file = async () => (await navigator.storage.getDirectory()).getFileHandle("autosave.json", { create: true });
    // Like the real Save dialog, an existing file is emptied before the page gets its handle.
    w.showSaveFilePicker = async () => {
      const h = await file();
      const wr = await h.createWritable();
      await wr.close();
      return h;
    };
    // The real Open dialog leaves the file as it is.
    w.showOpenFilePicker = async () => [await file()];
  });
}
const readFile = (page: Page) =>
  page.evaluate(async () => {
    const h = await (await navigator.storage.getDirectory()).getFileHandle("autosave.json", { create: true });
    return (await h.getFile()).text();
  });
const writeFile = (page: Page, text: string) =>
  page.evaluate(async (t) => {
    const h = await (await navigator.storage.getDirectory()).getFileHandle("autosave.json", { create: true });
    const w = await h.createWritable();
    await w.write(t);
    await w.close();
  }, text);
const openMenu = (page: Page) => page.locator("summary", { hasText: "Backup" }).click();

/*
 * The browser's private file system stands in for a file picked on disk (tests cannot drive the
 * native picker). Restarting is not tested here: on GitHub's Ubuntu runners, reading such a handle
 * back from IndexedDB after a reload makes Chromium exit (seen with plain code, without the app).
 * Real installs store a handle to a file on disk, a different path. Restart behaviour (resume with
 * or without permission) is covered by tests/fileMirror.test.ts.
 */
test("saves to the chosen file after every change, and stops when asked", async ({ page }) => {
  await fakePicker(page);
  await start(page, { demo: true });
  await writeFile(page, "");
  await openMenu(page);
  await page.getByRole("button", { name: "Save automatically to a new file…" }).click();
  await expect(page.locator(".toast")).toHaveText("Automatic saving to “autosave.json” started");
  await expect.poll(async () => JSON.parse((await readFile(page)) || "{}").claims?.length).toBe(8);
  await openMenu(page);
  await expect(page.locator(".menu-section .autosave-state")).toContainText("Saving to “autosave.json”");
  await page.keyboard.press("Escape");

  // Each change reaches the file shortly after.
  const card = page.locator("article", { hasText: "Dr Martin" });
  for (const note of ["Called the mutuelle", "Second note"]) {
    await card.getByRole("button", { name: "Add note" }).click();
    await page.getByRole("dialog").getByLabel("Note").fill(note);
    await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
    await expect.poll(() => readFile(page), { timeout: 5000 }).toContain(note);
  }

  // Stop: the file no longer changes.
  await page.clock.install();
  await openMenu(page);
  await page.getByRole("button", { name: "Stop automatic saving" }).click();
  const before = await readFile(page);
  await card.getByRole("button", { name: "Add note" }).click();
  await page.getByRole("dialog").getByLabel("Note").fill("Not saved to the file");
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  await saved(page);
  await expect(card.getByText("History (4)")).toBeVisible(); // recorded in the app…
  // …and nothing is left that could write to the file: a write would come 0.8 s after the change. The time is jumped over, not waited for.
  await page.clock.runFor(5000);
  await openMenu(page);
  await expect(page.getByRole("button", { name: "Save automatically to a new file…" })).toBeVisible(); // not linked any more
  expect(await readFile(page)).toBe(before);
});

test("choosing an existing file that holds a backup merges it first (and the Save dialog would have emptied it)", async ({ page }) => {
  await fakePicker(page);
  await start(page);
  await writeFile(page, JSON.stringify({ version: 3, claims: [{ id: "from-file", label: "From the file", category: "pharmacy", amount: 1000, date: "2026-01-05", items: [], log: [], mod: 1 }], deleted: {} }));
  await openMenu(page);
  await page.getByRole("button", { name: "Use an existing file…" }).click();
  await page.locator("button.chip", { hasText: "All" }).click();
  await expect(page.locator(".card .title")).toHaveText(["From the file"]);
  await expect.poll(() => readFile(page)).toContain("From the file");
});

test("browsers without file access show the manual backup instead", async ({ page }) => {
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await start(page);
  await openMenu(page);
  await expect(page.getByText("needs Chrome or Edge on a computer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save automatically to a new file…" })).toHaveCount(0);
});

test("erasing right after a change still leaves that change in the file", async ({ page }) => {
  await fakePicker(page);
  await start(page, { demo: true });
  await writeFile(page, "");
  await openMenu(page);
  await page.getByRole("button", { name: "Save automatically to a new file…" }).click();
  await expect.poll(async () => JSON.parse((await readFile(page)) || "{}").claims?.length).toBe(8);
  // Add a note and erase at once: the debounced write has not happened yet.
  const card = page.locator("article", { hasText: "Dr Martin" });
  await card.getByRole("button", { name: "Add note" }).click();
  await page.getByRole("dialog").getByLabel("Note").fill("Last change before erasing");
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  await openMenu(page);
  await page.getByRole("button", { name: "Erase all my data…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Erase everything" }).click();
  await expect(page.locator(".empty")).toBeVisible();
  const text = await readFile(page);
  expect(JSON.parse(text).claims).toHaveLength(8); // the file was not emptied
  expect(text).toContain("Last change before erasing");
});

test("erasing everything also forgets the code and the language, and goes on even if automatic saving cannot be stopped", async ({ page }) => {
  await fakePicker(page);
  await start(page, { demo: true });
  await writeFile(page, "");
  await page.getByLabel("Language").selectOption("fr");
  await page.getByLabel("Langue").selectOption("en");
  await openMenu(page);
  await page.getByRole("button", { name: "Set a code…" }).click();
  const lock = page.getByRole("dialog");
  await lock.getByLabel("New code", { exact: true }).fill("1234");
  await lock.getByLabel("Repeat the new code").fill("1234");
  await lock.getByRole("button", { name: "Set the code" }).click();
  await expect(page.locator(".toast")).toHaveText("Code set");
  await openMenu(page);
  await page.getByRole("button", { name: "Save automatically to a new file…" }).click();
  await expect.poll(async () => JSON.parse((await readFile(page)) || "{}").claims?.length).toBe(8);
  // The browser refuses to forget the file.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (key === "autoSaveFile") throw new DOMException("refused", "UnknownError");
      return put.call(this, value, key);
    };
  });
  await openMenu(page);
  await page.getByRole("button", { name: "Erase all my data…" }).click();
  await expect(page.getByRole("dialog")).toContainText("Your code and the language you chose are forgotten too.");
  await page.getByRole("dialog").getByRole("button", { name: "Erase everything" }).click();
  await expect(page.locator(".empty")).toBeVisible(); // not the locked screen
  await expect(page.getByText("Everything was erased from this device, but automatic saving could not be stopped cleanly")).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  expect(JSON.parse(await readFile(page)).claims).toHaveLength(8);
});

test("after an erase, choosing the same file with 'Use an existing file' brings the data back", async ({ page }) => {
  await fakePicker(page);
  await start(page, { demo: true });
  await writeFile(page, "");
  await openMenu(page);
  await page.getByRole("button", { name: "Save automatically to a new file…" }).click();
  await expect.poll(async () => JSON.parse((await readFile(page)) || "{}").claims?.length).toBe(8);
  await openMenu(page);
  await page.getByRole("button", { name: "Erase all my data…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Erase everything" }).click();
  await expect(page.locator(".empty")).toBeVisible();
  await openMenu(page);
  await page.getByRole("button", { name: "Use an existing file…" }).click();
  await page.locator("button.chip", { hasText: "All" }).click();
  await expect(page.locator(".card")).toHaveCount(8);
  expect(JSON.parse(await readFile(page)).claims).toHaveLength(8);
});

test("an existing file that cannot be merged is left untouched and not linked", async ({ page }) => {
  await fakePicker(page);
  await start(page, { demo: true });
  for (const [text, message] of [
    ['{"hello":"world"}', "This file is not a valid backup"],
    ['{"version":3,"claims":[', "This file is not a valid backup"],
    ['{"version":4,"claims":[],"attachmentsBlobs":{"f":{"mime":"application/pdf","data":""}}}', "This backup holds attached files, which the automatic copy would replace without them. Nothing was changed: import it from the Backup menu, then choose another file."],
    ['{"version":6,"claims":[]}', "This file was made by a newer version of the app. Reload the app to update it, then import the file again. Nothing was changed."],
  ] as const) {
    await writeFile(page, text);
    await openMenu(page);
    await page.getByRole("button", { name: "Use an existing file…" }).click();
    await expect(page.locator(".toast")).toHaveText(message);
    expect(await readFile(page)).toBe(text);
    await openMenu(page);
    await expect(page.getByRole("button", { name: "Use an existing file…" })).toBeVisible(); // still not linked
    await page.keyboard.press("Escape");
  }
});

test("what another computer adds to the linked file appears here without doing anything else", async ({ page }) => {
  await fakePicker(page);
  await start(page, { demo: true });
  await writeFile(page, "");
  await openMenu(page);
  await page.getByRole("button", { name: "Save automatically to a new file…" }).click();
  await expect.poll(async () => JSON.parse((await readFile(page)) || "{}").claims?.length).toBe(8);
  // Another computer writes the shared file; it is read before the next change made here is written.
  const file = JSON.parse(await readFile(page));
  const theirs = { ...file.claims[0], id: "from-b", label: "Added on the other computer", items: [], log: [], needsRequest: false };
  await writeFile(page, JSON.stringify({ ...file, claims: [...file.claims, theirs] }));
  await page.getByRole("button", { name: /^All/ }).click();
  const card = page.locator("article", { hasText: "Dr Martin" });
  await card.getByRole("button", { name: "Add note" }).click();
  await page.getByRole("dialog").getByLabel("Note").fill("A change here");
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  await expect(page.locator("article", { hasText: "Added on the other computer" })).toHaveCount(1);
  await expect.poll(() => readFile(page)).toContain("A change here");
  expect(await readFile(page)).toContain("Added on the other computer");
});

test("choosing an existing file says which expense was changed on both sides", async ({ page }) => {
  await fakePicker(page);
  const day = "2026-01-05";
  await start(page, { data: { v: 2, deleted: {}, claims: [{ id: "a", date: day, label: "Dr Martin", cat: "Pharmacie", amount: 10, log: [], mod: 1, items: [] }] } });
  await writeFile(page, JSON.stringify({ version: 3, deleted: {}, claims: [{ id: "a", date: day, label: "Dr Martin", category: "pharmacy", amount: 1200, items: [], mod: 5000, log: [{ t: 5000, text: "Expense edited" }] }] }));
  await page.getByRole("button", { name: /^All/ }).click();
  await page.locator("article").getByRole("button", { name: "Edit" }).click();
  await page.getByRole("dialog").getByLabel("Amount paid (€)").fill("15");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await openMenu(page);
  await page.getByRole("button", { name: "Use an existing file…" }).click();
  await expect(page.locator(".toast")).toHaveText("Automatic saving to “autosave.json” started. 1 expense was edited on both devices, please check: Dr Martin");
  await expect(page.locator("article")).toContainText("Paid €15.00");
  await expect.poll(async () => JSON.parse(await readFile(page)).claims[0].amount).toBe(1500);
});
