import { execSync } from "node:child_process";
import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import preact from "@preact/preset-vite";
import { VitePWA } from "vite-plugin-pwa";

/**
 * What the page may load or run: its own files, nothing else, and no connection at all from the page (the service worker, which
 * keeps the app usable offline, fetches the files of the app by itself). Only in the build: the development server needs inline scripts.
 * `blob:` for pictures only: an attached photo is shown from the device's own memory (src/ui/dialogs/FileDialog.tsx).
 * `style` objects in the code go through the DOM, which style-src does not concern.
 */
const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "font-src 'self'", "manifest-src 'self'",
  "worker-src 'self'", "connect-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join("; ");
const csp: Plugin = {
  name: "csp",
  apply: "build",
  transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" }],
};

/** Which version this is, shown in the Backup menu: the commit it is built from (BUILD_ID replaces it in the tests of the updates). */
function buildId(): string {
  if (process.env.BUILD_ID) return process.env.BUILD_ID;
  try {
    return execSync("git rev-parse --short=7 HEAD", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "?";
  }
}

export default defineConfig({
  base: "./",
  // The day of the build (not the minute: two builds of the same day are the same): a clock before it is wrong.
  define: { __BUILT_AT__: Math.floor(Date.now() / 86_400_000) * 86_400_000, __BUILD_ID__: JSON.stringify(buildId()) },
  plugins: [
    preact(),
    csp,
    VitePWA({
      // A new version waits until the person asks for it (src/ui/update.ts, which also registers the service worker).
      registerType: "prompt",
      injectRegister: false,
      workbox: { clientsClaim: true, globPatterns: ["**/*.{js,css,html,svg,png,woff2}"], importScripts: ["notify-sw.js"] },
      includeAssets: ["icon.svg", "apple-touch-icon.png"],
      manifest: {
        id: "./",
        // The UI is bilingual; the home-screen name is in French, the user's language.
        name: "Mes dépenses",
        short_name: "Mes dépenses",
        description: "Suivi des dépenses et des remboursements attendus / Track your expenses and the refunds you expect.",
        lang: "fr",
        start_url: "./",
        scope: "./",
        display: "standalone",
        background_color: "#f3f5f6",
        theme_color: "#0e5a63",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
        ],
      },
    }),
  ],
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Run under a zone far from Paris so any reliance on the machine zone shows up.
    env: { TZ: "Pacific/Auckland" },
  },
});
