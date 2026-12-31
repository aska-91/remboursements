import { expect, saved, start, test } from "./fixtures";
import type { Page } from "@playwright/test";

/**
 * Measurements with thousands of expenses, on a processor slowed down four times. Not a check but a tool: the times depend
 * on the machine, so it only runs when asked (PERF=1 npx playwright test perf --workers=1). What must stay true whatever the
 * machine (how many cards are drawn, which ones are drawn again) is in list.spec.ts.
 */
test.skip(!process.env.PERF, "measurements: run with PERF=1");
test.setTimeout(300_000);

async function fill(page: Page, n: number) {
  await page.evaluate(async (count) => {
    const cats = ["gp", "pharmacy", "purchase", "travel", "groceries", "other", "specialist", "family"];
    const day = 86_400_000;
    const now = Date.now();
    const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
    const db = await new Promise<IDBDatabase>((ok, no) => { const q = indexedDB.open("refund-tracker"); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
    const tx = db.transaction("claims", "readwrite");
    for (let i = 0; i < count; i++) {
      const t = now - (i % 1500) * day - i;
      const category = cats[i % cats.length]!;
      const care = category === "gp" || category === "specialist" || category === "pharmacy";
      const paid = i % 3 !== 0;
      const item = (k: string, source: string, expected: number) => ({
        id: `${i}${k}`, source, expected, due: ymd(t + 10 * day), received: paid ? expected : null, receivedDate: paid ? ymd(t + 9 * day) : "",
        writeOff: false, refused: false, refusedReason: "", lastChase: "",
      });
      tx.objectStore("claims").put({
        id: `p${i}`, date: ymd(t), label: `Expense number ${i}`, category, store: category === "purchase" ? `Store ${i % 20}` : "", practitioner: care ? `Dr ${i % 15}` : "",
        subcategory: care ? "" : `Sub ${i % 12}`, beneficiary: i % 4 ? "" : `Person ${i % 5}`, project: "", amount: 1000 + (i % 90) * 100, ref: "", notes: "",
        archived: false, cancelled: i % 40 === 0, returnBy: "", returnedDate: "", tracking: "", refundMode: "original_payment", needsRequest: false, claimBy: "", sentDate: "",
        log: [{ t, text: "Expense created (€10.00)" }, { t: t + 1, text: "Received €5.00" }], mod: t + 1, items: care ? [item("a", "social_security", 600), item("b", "mutuelle", 300)] : [],
      });
    }
    await new Promise((ok) => { tx.oncomplete = ok; });
    db.close();
  }, n);
}

/**
 * Milliseconds from an action done inside the page to the screen drawn after it. Everything happens in the page, with plain
 * selectors: looking for a button by its role in a page of thousands of cards costs Playwright more than the app itself.
 */
function timed(page: Page, act: { click?: string; type?: [string, string]; choose?: [string, string] }, done: string): Promise<number> {
  return page.evaluate(async ([a, selector]) => {
    const drawn = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const set = (sel: string, value: string, event: string) => {
      const el = document.querySelector<HTMLInputElement>(sel)!;
      el.value = value;
      el.dispatchEvent(new Event(event, { bubbles: true }));
    };
    const t0 = performance.now();
    if (a.click) document.querySelector<HTMLElement>(a.click)!.click();
    if (a.type) set(...a.type, "input");
    if (a.choose) set(...a.choose, "change");
    do await drawn(); while (!document.querySelector(selector));
    return Math.round(performance.now() - t0);
  }, [act, done] as const);
}

for (const n of [1000, 5000]) {
  test(`${n} expenses, processor slowed down four times`, async ({ page }) => {
    await start(page);
    await fill(page, n);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const out: Record<string, number> = {};
    const t0 = Date.now();
    await page.reload();
    await page.waitForSelector("article");
    out.open = Date.now() - t0;
    out.all = await timed(page, { click: ".seg .chip:last-child" }, ".seg .chip:last-child[aria-pressed=true]");
    out.cardsDrawn = await page.evaluate(() => document.querySelectorAll("article").length);
    out.search = await timed(page, { type: [".filters input", "number 77"] }, "article");
    await timed(page, { type: [".filters input", ""] }, "article");
    out.openNote = await timed(page, { click: "article .card-actions .btn" }, "dialog textarea");
    await timed(page, { type: ["dialog textarea", "x"] }, "dialog textarea");
    out.saveNote = await timed(page, { click: "dialog button[type=submit]" }, "article .logrow:nth-child(3)");
    await saved(page);
    out.openForm = await timed(page, { click: ".app-header .btn.primary" }, "dialog form");
    out.typeOneLetter = await timed(page, { type: ["dialog input[data-autofocus]", "a"] }, "dialog form");
    await timed(page, { click: "dialog .row.end .btn" }, "body:not(:has(dialog))");
    out.history = await timed(page, { click: ".views button:nth-child(4)" }, ".timeline");
    out.historyFilter = await timed(page, { choose: [".filters-panel select", "travel"] }, ".timeline");
    console.log(`PERF ${n} ${JSON.stringify(out)}`);
    expect(out.cardsDrawn).toBeGreaterThan(0);
  });
}
