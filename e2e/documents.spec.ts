import type { Locator, Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, saved, start, test } from "./fixtures";

/** Every test ends with: nothing of a missing document is ever shown as something to do. */
const open = async (page: Page, name = "Blood test") => {
  const card = page.locator("article", { hasText: name }).first();
  const toggle = card.locator(".docs-toggle");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  return card.locator(".docs");
};
const attach = (docs: Locator, files: Parameters<Locator["setInputFiles"]>[0]) => docs.locator(".docs-picker").setInputFiles(files);
const toast = (page: Page) => page.locator(".toast");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const pdf = (name = "invoice.pdf") => ({ name, mimeType: "application/pdf", buffer: PDF });

/** A photo as a phone makes it: large, with the place written in it. */
async function photo(page: Page, w = 3000, h = 1500) {
  const plain = Buffer.from(await page.evaluate(async ([w, h]) => {
    const c = document.createElement("canvas");
    c.width = w!; c.height = h!;
    const g = c.getContext("2d")!;
    g.fillStyle = "#c33"; g.fillRect(0, 0, w!, h!);
    const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), "image/jpeg"));
    return [...new Uint8Array(await b.arrayBuffer())];
  }, [w, h]));
  const place = Buffer.from("Exif\0\0GPS-SECRET-PLACE");
  const size = place.length + 2;
  return { name: "IMG_1.jpeg", mimeType: "image/jpeg", buffer: Buffer.concat([plain.subarray(0, 2), Buffer.from([0xff, 0xe1, size >> 8, size & 255]), place, plain.subarray(2)]) };
}
/** What is stored, read past the app. */
const stored = (page: Page, name = "refund-tracker") => page.evaluate(async (db) => {
  const d = await new Promise<IDBDatabase>((ok, no) => { const q = indexedDB.open(db); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  const all = await new Promise<{ id: string; mime: string; bytes: ArrayBuffer }[]>((ok) => { const q = d.transaction("blobs").objectStore("blobs").getAll(); q.onsuccess = () => ok(q.result); });
  d.close();
  return all.map((f) => ({ mime: f.mime, size: f.bytes.byteLength, text: new TextDecoder("latin1").decode(f.bytes) }));
}, name);
const axe = async (page: Page) => {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  }
};

test("the checklist: add, tick, rename, remove, with the keyboard, kept after a reload, and nothing else changes", async ({ page }) => {
  await start(page, { demo: true });
  const top = await page.locator(".overview, .summary, main").first().innerText();
  const status = await page.locator("article", { hasText: "Blood test" }).locator(".pill, .status").first().innerText();
  let docs = await open(page);
  await expect(docs.getByText("Optional, just for you")).toBeVisible();
  await docs.getByRole("button", { name: "+ Care sheet" }).click();
  await expect(docs.getByRole("button", { name: "+ Care sheet" })).toHaveCount(0); // offered once
  await docs.getByRole("button", { name: "Another document…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name of the document").fill("Letter");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(docs.locator(".docs-toggle")).toHaveText("Documents (0 of 2 sent)");

  const sheet = docs.getByRole("checkbox", { name: "Care sheet" });
  await sheet.focus();
  await page.keyboard.press("Space");
  await expect(sheet).toBeChecked();
  await expect(docs.locator("li", { hasText: "Care sheet" })).toContainText(/sent on \d\d\/\d\d\/\d{4}/);
  await docs.getByRole("button", { name: "Rename: Letter" }).click();
  await expect(dialog.getByLabel("Name of the document")).toHaveValue("Letter");
  await dialog.getByLabel("Name of the document").fill("Doctor's letter");
  await dialog.getByRole("button", { name: "Rename" }).click();
  await saved(page);
  await page.reload();
  docs = await open(page);
  await expect(docs.locator(".docs-toggle")).toHaveText("Documents (1 of 2 sent)");
  await expect(docs.getByRole("checkbox", { name: "Care sheet" })).toBeChecked();
  await docs.getByRole("button", { name: "Remove from the checklist: Doctor's letter" }).focus();
  await page.keyboard.press("Enter");
  await expect(docs.locator("li")).toHaveCount(1);
  await expect(docs.locator(".docs-toggle")).toBeFocused();

  expect(await page.locator("article", { hasText: "Blood test" }).locator(".pill, .status").first().innerText()).toBe(status);
  const figures = (t: string) => t.match(/€[\d.,]+/g)?.slice(0, 4);
  expect(figures(await page.locator(".overview, .summary, main").first().innerText())).toEqual(figures(top));
  await page.getByRole("searchbox").fill("care sheet");
  await expect(page.locator("article")).toHaveCount(1);
});

test("a photo is made smaller, without its place, shown, and deleted; a PDF is kept as it is and opens", async ({ page }) => {
  await start(page, { demo: true });
  const docs = await open(page);
  await docs.getByRole("button", { name: "+ Invoice" }).click();
  await attach(docs, [await photo(page), pdf()]);
  await expect(toast(page)).toHaveText("2 files attached.");
  await expect(docs.locator(".docs-toggle")).toHaveText("Documents (0 of 1 sent, 2 files)");
  await saved(page);
  const files = (await stored(page)).sort((a, b) => a.mime.localeCompare(b.mime));
  expect(files.map((f) => f.mime)).toEqual(["application/pdf", "image/jpeg"]);
  expect(files[0]!.text).toBe(PDF.toString("latin1"));
  expect(files[1]!.text).not.toMatch(/Exif|SECRET/);

  await page.reload();
  const again = await open(page);
  await again.getByLabel("Document IMG_1.jpg goes with").selectOption({ label: "Invoice" });
  await again.getByRole("button", { name: "View: IMG_1.jpg" }).click();
  const dialog = page.getByRole("dialog");
  const picture = dialog.getByRole("img", { name: "IMG_1.jpg" });
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([2000, 1000]);
  const box = (await picture.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await axe(page);
  const url = (await picture.getAttribute("src"))!;
  const readable = () => page.evaluate((u) => new Promise<boolean>((r) => { const i = new Image(); i.onload = () => r(true); i.onerror = () => r(false); i.src = u; }), url);
  expect(await readable()).toBe(true);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(again.getByRole("button", { name: "View: IMG_1.jpg" })).toBeFocused();

  await again.getByRole("button", { name: "View: invoice.pdf" }).click();
  await expect(dialog.getByRole("link", { name: "Open in a new tab" })).toHaveAttribute("href", /^blob:/);
  const download = page.waitForEvent("download");
  await dialog.getByRole("link", { name: "Download" }).click();
  const got = await download;
  expect(got.suggestedFilename()).toBe("invoice.pdf");
  expect(await readFile(await got.path())).toEqual(PDF);
  await page.keyboard.press("Escape");

  await again.getByRole("button", { name: "Delete file: IMG_1.jpg" }).click();
  await expect(dialog).toContainText("will be deleted from this device for good");
  await dialog.getByRole("button", { name: "Delete the file" }).click();
  await expect(toast(page)).toHaveText("File deleted");
  await saved(page);
  expect((await stored(page)).map((f) => f.mime)).toEqual(["application/pdf"]);
});

test("the address of a picture stops working when it is closed", async ({ page }) => {
  await start(page, { demo: true });
  await page.evaluate(() => {
    const w = window as unknown as { given: string[]; back: string[] };
    w.given = []; w.back = [];
    const [make, undo] = [URL.createObjectURL.bind(URL), URL.revokeObjectURL.bind(URL)];
    URL.createObjectURL = (b: Blob) => { const u = make(b); w.given.push(u); return u; };
    URL.revokeObjectURL = (u) => { w.back.push(u); undo(u); };
  });
  const docs = await open(page);
  await attach(docs, await photo(page, 40, 20));
  await docs.getByRole("button", { name: "View: IMG_1.jpg" }).click();
  await expect(page.getByRole("dialog").getByRole("img")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => { const w = window as unknown as { given: string[]; back: string[] }; return w.given.length === 1 && w.back.includes(w.given[0]!); })).toBe(true);
});

test("what cannot be kept is refused with the reason, and nothing changes", async ({ page }) => {
  await start(page, { demo: true });
  const docs = await open(page);
  await attach(docs, { name: "page.html", mimeType: "text/html", buffer: Buffer.from("<script>alert(1)</script>") });
  await expect(toast(page)).toContainText("only photos and PDFs");
  await attach(docs, { name: "drawing.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>") });
  await expect(toast(page)).toContainText("“drawing.svg” was not added");
  await attach(docs, { name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html>") });
  await expect(toast(page)).toContainText("cannot read it");
  await attach(docs, { name: "big.pdf", mimeType: "application/pdf", buffer: Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]) });
  await expect(toast(page)).toContainText("larger than 10 MB");
  // The device is full: as the browser says it beforehand, then only when writing.
  await page.evaluate(() => { navigator.storage.estimate = async () => ({ quota: 1_000_000, usage: 999_000 }); });
  await attach(docs, pdf("full.pdf"));
  await expect(toast(page)).toContainText("“full.pdf” was not added: there is not enough space left");
  await page.evaluate(() => {
    navigator.storage.estimate = async () => ({});
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (v: unknown, k?: IDBValidKey) { if (this.name === "blobs") throw new DOMException("full", "QuotaExceededError"); return k === undefined ? put.call(this, v) : put.call(this, v, k); };
  });
  await attach(docs, pdf("late.pdf"));
  await expect(toast(page)).toContainText("“late.pdf” was not added: there is not enough space left");
  await expect(docs.locator(".docs-toggle")).toHaveText("Documents");
  await saved(page);
  expect(await stored(page)).toEqual([]);
  // The expenses can still be changed.
  await docs.getByRole("button", { name: "+ Invoice" }).click();
  await expect(docs.locator("li")).toHaveCount(1);
});

test("deleting the expense deletes its files; erasing everything too", async ({ page }) => {
  await start(page, { demo: true });
  await attach(await open(page), pdf());
  await attach(await open(page, "Coat"), pdf("coat.pdf"));
  await expect(toast(page)).toHaveText("File attached.");
  await saved(page);
  expect(await stored(page)).toHaveLength(2);
  await page.locator("article", { hasText: "Blood test" }).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Its attached file is deleted too");
  await page.getByRole("dialog").getByRole("button", { name: /Delete/ }).click();
  await expect(page.locator("article", { hasText: "Blood test" })).toHaveCount(0);
  await saved(page);
  expect(await stored(page)).toHaveLength(1);
  await page.locator("summary", { hasText: "Backup" }).click();
  await page.getByRole("button", { name: "Erase all my data…" }).click();
  await expect(page.getByRole("dialog")).toContainText("The attached file is erased too");
  await page.getByRole("dialog").locator(".danger-fill").click();
  await page.locator(".empty").first().waitFor();
  expect(await stored(page)).toEqual([]);
});

test("a backup holds the files only when asked, and brings them back after everything was erased", async ({ page }) => {
  await start(page, { demo: true });
  const menu = async () => { if (!(await page.locator(".menu-pop").first().isVisible())) await page.locator("summary", { hasText: "Backup" }).click(); };
  await menu();
  await expect(page.getByLabel(/Include the attached files/)).toHaveCount(0); // nothing to include
  await page.keyboard.press("Escape");
  await attach(await open(page), pdf());
  await expect(toast(page)).toHaveText("File attached.");
  const save = async (withFiles: boolean) => {
    await menu();
    await page.getByLabel(/Include the attached files/).setChecked(withFiles);
    const d = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export a full backup" }).click();
    return readFile(await (await d).path());
  };
  const light = await save(false);
  await expect(toast(page)).toHaveText("File saved, without the attached files");
  expect(light.toString()).not.toContain("attachmentsBlobs");
  const full = await save(true);
  await expect(toast(page)).toHaveText("File saved with 1 attached file");
  await menu();
  await axe(page);

  const bring = async (buffer: Buffer) => {
    await page.locator(".menu input[type=file]").setInputFiles({ name: "b.json", mimeType: "application/json", buffer });
    await page.getByRole("dialog").locator(".btn.primary").click();
    await expect(toast(page)).toContainText("Backup imported");
  };
  await start(page);
  await bring(light);
  let docs = await open(page);
  await expect(docs.getByText("Not on this device")).toBeVisible();
  await expect(docs.getByRole("button", { name: "View: invoice.pdf" })).toHaveCount(0);
  await bring(full); // nothing new but the file
  await expect(toast(page)).toContainText("1 attached file added.");
  await saved(page);
  expect((await stored(page))[0]!.text).toBe(PDF.toString("latin1"));
  await page.reload();
  docs = await open(page);
  await docs.getByRole("button", { name: "View: invoice.pdf" }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Download" })).toBeVisible();
});

test("the content of the files is read only to show one: not with the list, nor before the code is typed", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { seen: string[] };
    w.seen = [];
    const name = (s: IDBObjectStore) => s.name;
    for (const m of ["get", "getAll", "getAllKeys", "getKey", "openCursor"] as const) {
      const real = IDBObjectStore.prototype[m] as (...a: unknown[]) => unknown;
      (IDBObjectStore.prototype as unknown as Record<string, unknown>)[m] = function (this: IDBObjectStore, ...a: unknown[]) { w.seen.push(`${name(this)}.${m}`); return real.apply(this, a); };
    }
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...a: Parameters<typeof open>) { w.seen.push("open"); return open.apply(this, a); };
  });
  const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  await start(page, { demo: true });
  await attach(await open(page), pdf());
  await expect(toast(page)).toHaveText("File attached.");
  await saved(page);
  await page.reload();
  const docs = await open(page);
  await expect(docs.getByRole("button", { name: "View: invoice.pdf" })).toBeVisible();
  expect((await seen()).filter((x) => x === "blobs.get" || x === "blobs.getAll")).toEqual([]);

  await page.locator("summary", { hasText: "Backup" }).click();
  await page.getByRole("button", { name: "Set a code…" }).click();
  await page.getByLabel("New code", { exact: true }).fill("1234");
  await page.getByLabel("Repeat the new code").fill("1234");
  await page.getByRole("button", { name: "Set the code" }).click();
  await expect(toast(page)).toHaveText("Code set");
  await page.reload();
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  expect(await seen()).toEqual([]);
  // Forgotten code: everything goes, the files too.
  await page.getByRole("button", { name: /Forgot/ }).click();
  await page.locator(".danger-fill").click();
  await page.locator(".empty").first().waitFor();
  expect(await stored(page)).toEqual([]);
});

test("a new expense can start with a checklist, and never has to", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: /New expense|Add an expense/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[data-autofocus]").fill("Dentist");
  await dialog.getByLabel(/^Amount/).first().fill("50");
  await dialog.getByRole("button", { name: "Add a document checklist (optional)" }).click();
  const name = dialog.getByLabel("Name of the document");
  await expect(name).toBeFocused();
  await dialog.getByRole("button", { name: "+ Invoice" }).click();
  await name.fill("Quote");
  await name.press("Enter"); // adds the name, does not save the expense
  await expect(dialog.locator(".docs-form li")).toHaveCount(2);
  await name.fill("X-ray"); // not added yet: counts too
  await axe(page);
  await dialog.locator("button[type=submit]").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("article .docs-toggle")).toHaveText("Documents (0 of 3 sent)");
});

test("demo in French: examples of documents, readable on any screen, without accessibility violation; leaving deletes them", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("refund-tracker-lang", "fr"));
  await page.goto("/?demo");
  await page.locator(".card").first().waitFor();
  expect(await stored(page, "refund-tracker-demo")).toHaveLength(3);
  await page.locator("button.chip", { hasText: /^Tou/ }).click();
  await page.getByRole("searchbox").fill("exemple-feuille-de-soins");
  await expect(page.locator("article")).toHaveCount(1);
  const card = page.locator("article").first();
  await expect(card.locator(".docs-toggle")).toHaveText("Documents (1 sur 2 envoyé, 1 fichier)");
  await card.locator(".docs-toggle").click();
  await expect(card.getByText("Facultatif, pour vous seulement")).toBeVisible();
  await axe(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("documents.png") });
  await card.getByRole("button", { name: /^Voir/ }).click();
  await expect(page.getByRole("dialog").getByRole("img")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Quitter la démo/ }).first().click();
  await page.locator(".empty").first().waitFor();
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).not.toContain("refund-tracker-demo");
});

test("a thousand expenses with documents: fifty drawn, every section folded", async ({ page }) => {
  await start(page);
  const made = { version: 3, deleted: {}, claims: Array.from({ length: 1000 }, (_, k) => ({
    id: `p${k}`, date: "2026-01-02", label: `Expense ${k}`, category: "gp", amount: 1000, mod: 1767300000000, log: [], items: [{ id: `i${k}`, source: "mutuelle", expected: 500, due: "2026-02-01" }],
    docs: [{ id: `d${k}`, label: "Care sheet", sent: k % 2 === 0, sentDate: "" }], attachments: [{ id: `f${k}`, name: `f${k}.pdf`, mime: "application/pdf", size: 1000, addedAt: 1767300000000, docId: "" }],
  })) };
  await page.locator("input[type=file]").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(made)) });
  await page.getByRole("dialog").locator(".btn.primary").click();
  await expect(page.locator("article")).toHaveCount(50);
  await expect(page.locator(".docs-body")).toHaveCount(0);
  await page.getByRole("searchbox").fill("f777.pdf");
  await expect(page.locator("article")).toHaveCount(1);
});
