import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };

export interface AppServer {
  url: string;
  /** The folder served: changing it is a deployment. */
  dir: string;
  /** Added to the service worker, to make it look like another version without another build. */
  version: number;
  /** How many times the service worker was asked for. */
  asked: number;
  close(): Promise<void>;
}

/** A built app on its own address (a free port), whose files can change while it is open, as a deployment does. */
export async function serveApp(dir = "dist"): Promise<AppServer> {
  const http = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const name = path === "/" ? "/index.html" : path;
    if (name === "/sw.js") app.asked++;
    readFile(join(app.dir, name)).then(
      (body) => {
        // Kept ten minutes by the browser, as on GitHub Pages: an update must not wait for that.
        res.writeHead(200, { "content-type": TYPES[extname(name)] ?? "application/octet-stream", "cache-control": "max-age=600" });
        res.end(name === "/sw.js" && app.version > 1 ? `${body.toString()}\n// version ${app.version}` : body);
      },
      () => { res.writeHead(404); res.end(); },
    );
  });
  const app: AppServer = {
    url: "", dir, version: 1, asked: 0,
    close: async () => { http.closeAllConnections(); await new Promise((r) => http.close(r)); },
  };
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  app.url = `http://localhost:${(http.address() as AddressInfo).port}/`;
  return app;
}
