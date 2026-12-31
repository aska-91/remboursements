import { expect, start, test } from "./fixtures";

/** A phone, a phone page zoomed to 400%, and a short computer window. */
for (const [width, height] of [[390, 664], [320, 256], [1280, 400]] as const) {
  test(`the whole backup menu can be reached at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await start(page, { demo: true });
    const summary = page.locator("summary", { hasText: "Backup" });
    await summary.click();
    const pop = page.locator(".menu-pop");
    const box = (await pop.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    // The first and the last button, by scrolling the menu itself (the wheel over it), really on the screen.
    await expect(page.getByRole("button", { name: "Export to CSV (spreadsheet)" })).toBeInViewport({ ratio: 1 });
    const last = page.getByRole("button", { name: "Erase all my data…" });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await pop.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(last).toBeInViewport({ ratio: 1 });
    // Keyboard: focusing it scrolls it into view, Escape closes and gives the focus back.
    await pop.evaluate((el) => { el.scrollTop = 0; });
    await last.focus();
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(pop).toBeHidden();
    await expect(summary).toBeFocused();
    // A press outside closes it as well.
    await summary.click();
    await expect(pop).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(pop).toBeHidden();
    await summary.click();
    await last.click();
    await expect(page.getByRole("dialog")).toContainText("8 expenses");
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  });
}
