/**
 * Runs the router's `fetch` handler as a long-lived HTTP service, behind
 * CloudFront and the internal load balancer.
 *
 * The router keys its behaviour off the request's hostname -- the live give
 * frame on payments.1stflock.com, the sandbox one on sandbox.payments -- so the
 * URL it sees is rebuilt from the Host header, which CloudFront and the load
 * balancer pass through unchanged, and which the load balancer's host rule has
 * already limited to the router's own three hostnames.
 *
 * Two health paths, answered here rather than by the router:
 *   GET /health   the process is up. The kubelet's probes: readiness must not
 *                 hang on the bucket, or one blip would take every pod out.
 *   GET /healthz  the v1 alias resolves and its bundle is there. The external
 *                 check: it proves the whole path for a few hundred bytes,
 *                 where fetching /v1.js itself costs half a megabyte a probe.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { Bundles } from "./bundles";

export interface RouterWorker {
  fetch(request: Request, env: { BUNDLES: Bundles }): Promise<Response>;
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function createRouterServer(worker: RouterWorker, bundles: Bundles): Server {
  const env = { BUNDLES: bundles };

  return createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error("router host: request failed", err);
      if (!res.headersSent) res.writeHead(500, JSON_HEADERS);
      res.end(JSON.stringify({ error: "internal error" }));
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = requestUrl(req);
    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200, JSON_HEADERS);
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/healthz") {
      const version = await aliasTarget(bundles, "1");
      res.writeHead(version ? 200 : 503, JSON_HEADERS);
      res.end(req.method === "HEAD" ? undefined : JSON.stringify(version ? { status: "ok", v1: version } : { status: "unavailable" }));
      return;
    }

    // The router answers GET, HEAD and OPTIONS; it reads no request body.
    const response = await worker.fetch(new Request(url, { method: req.method, headers: headersOf(req) }), env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (!response.body || req.method === "HEAD") {
      res.end();
      return;
    }
    Readable.fromWeb(response.body as import("node:stream/web").ReadableStream).pipe(res);
  }
}

/** The URL the router would have seen at the edge, rebuilt from Host. */
export function requestUrl(req: IncomingMessage): URL {
  const host = (req.headers.host ?? "localhost").toLowerCase();
  const scheme = LOOPBACK.has(host.replace(/:\d+$/, "")) ? "http" : "https";
  return new URL(req.url ?? "/", `${scheme}://${host}`);
}

/** The version vN.js currently serves, if its bundle is in the bucket. */
async function aliasTarget(bundles: Bundles, major: string): Promise<string | null> {
  const pointer = await bundles.get(`donations-embed/latest/v${major}.txt`);
  const version = pointer ? (await pointer.text()).trim() : "";
  if (!/^\d+\.\d+\.\d+$/.test(version)) return null;
  const bundle = await bundles.get(`donations-embed/v${version}/donations-embed.js`);
  return bundle ? version : null;
}

function headersOf(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
  }
  return headers;
}
