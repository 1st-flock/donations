/**
 * Tiny HTTP server for the smoke suite.
 *
 * Serves three things on PREVIEW_PORT:
 *
 *   GET /            → the donor-page fixture, templated with
 *                      {{publishable_key}}, {{api_base_url}},
 *                      {{embed_bundle_url}}. The bundle URL points at the
 *                      same server's /embed.js so the donor page can load
 *                      the embed without a CORS or CDN dependency.
 *
 *   GET /embed.js    → the locally-built IIFE bundle from
 *                      donations/node/donations-embed/dist/index.iife.global.js.
 *                      Falls back to a clear 503 message if the bundle
 *                      isn't built (operator must `pnpm build` in the
 *                      embed package first).
 *
 *   GET /favicon.ico → empty 204 (silences the browser noise).
 *
 * Runs in the same process as the Playwright runner so we can template
 * the publishable_key at request time without restarting a separate
 * webServer between specs.
 */
import { createServer, type Server } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const FIXTURE_PATH = join(__dirname, "..", "..", "fixtures", "donor-page.html");

// Default location of the locally-built IIFE bundle. Operator can override
// with EMBED_BUNDLE_PATH if their dist lives somewhere else.
// The DIRECTORY is `donations-sdk`; the package inside it is still named
// `@1st-flock/donations-embed`. The directory was renamed and this path was
// not, so the preview server served a 404 for /embed.js and every spec
// failed on an embed that never upgraded.
const DEFAULT_BUNDLE_PATH = join(
  __dirname,
  "..",
  "..",
  "..",
  "node",
  "donations-sdk",
  "dist",
  "index.iife.global.js",
);

let activeServer: Server | null = null;
let templateCache: string | null = null;

function loadTemplate(): string {
  if (!templateCache) templateCache = readFileSync(FIXTURE_PATH, "utf8");
  return templateCache;
}

function renderPage(vars: Record<string, string>): string {
  let html = loadTemplate();
  for (const [k, v] of Object.entries(vars)) {
    html = html.replaceAll(`{{${k}}}`, v);
  }
  return html;
}

export interface StartedPreview {
  port: number;
  url: string;
  stop: () => Promise<void>;
}

export async function startPreviewServer(
  port: number,
  vars: { publishable_key: string; api_base_url: string },
): Promise<StartedPreview> {
  const bundlePath = process.env["EMBED_BUNDLE_PATH"] ?? DEFAULT_BUNDLE_PATH;
  const bundleUrl = `http://localhost:${port}/embed.js`;
  const renderVars = {
    publishable_key: vars.publishable_key,
    api_base_url: vars.api_base_url,
    embed_bundle_url: bundleUrl,
  };
  return await new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = (req.url ?? "/").split("?")[0];
      if (url === "/favicon.ico") {
        res.writeHead(204).end();
        return;
      }
      if (url === "/embed.js") {
        if (!existsSync(bundlePath)) {
          res.writeHead(503, { "Content-Type": "text/plain" });
          res.end(
            `[smoke] Embed bundle not found at ${bundlePath}.\n` +
              `Run: cd donations/node/donations-embed && pnpm build\n`,
          );
          return;
        }
        const stat = statSync(bundlePath);
        const buf = readFileSync(bundlePath);
        res.writeHead(200, {
          "Content-Type": "application/javascript; charset=utf-8",
          "Content-Length": buf.length,
          "Last-Modified": stat.mtime.toUTCString(),
          "Cache-Control": "no-store",
        });
        res.end(buf);
        return;
      }
      // All other paths get the donor page (single-page server).
      const html = renderPage(renderVars);
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(html);
    });
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      activeServer = server;
      resolve({
        port,
        url: `http://localhost:${port}`,
        stop: () =>
          new Promise<void>((r) => {
            server.close(() => {
              activeServer = null;
              r();
            });
          }),
      });
    });
  });
}

export async function stopPreviewServer(): Promise<void> {
  if (!activeServer) return;
  await new Promise<void>((r) => {
    activeServer!.close(() => {
      activeServer = null;
      r();
    });
  });
}
