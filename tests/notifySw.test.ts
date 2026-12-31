import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const HOME = "https://someone.github.io/remboursements/";
interface Win { url: string; visibilityState?: string; focus: () => Promise<string> }
const win = (url: string, visibilityState = "hidden"): Win => ({ url, visibilityState, focus: async () => `focused ${url}` });

/** Runs the file as the browser does, taps the notification, and says what came of it. */
async function tap(windows: Win[]): Promise<unknown> {
  let handler: ((e: object) => void) | undefined;
  const self = {
    addEventListener: (_: string, h: (e: object) => void) => { handler = h; },
    registration: { scope: HOME },
    clients: { matchAll: async () => windows, openWindow: async (u: string) => `opened ${u}` },
  };
  new Function("self", readFileSync("public/notify-sw.js", "utf8"))(self);
  let result: unknown;
  handler!({ notification: { close: () => undefined }, waitUntil: (p: unknown) => { result = p; } });
  return result;
}

describe("tapping the notification", () => {
  it("brings back a window of this app, the visible one first", async () => {
    expect(await tap([win(HOME), win(`${HOME}?x`, "visible")])).toBe(`focused ${HOME}?x`);
    expect(await tap([win("https://someone.github.io/other/", "visible"), win(HOME)])).toBe(`focused ${HOME}`);
  });
  it("never another site of the same address: a new window is opened", async () => {
    expect(await tap([win("https://someone.github.io/other/"), win("https://someone.github.io/remboursements-2/")])).toBe(`opened ${HOME}`);
    expect(await tap([])).toBe(`opened ${HOME}`);
  });
  it("opens a window when the browser refuses to bring one back", async () => {
    expect(await tap([{ url: HOME, focus: () => Promise.reject(new Error("no")) }])).toBe(`opened ${HOME}`);
  });
});
