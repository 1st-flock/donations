/**
 * donations-embed CDN router Worker.
 *
 * Serves the donations-embed JS bundle (and its accompanying SRI manifests
 * and SBOMs) at immutable, versioned URLs from `embed.1stflock.com`.
 *
 * URL contract:
 *   /vMAJOR.MINOR.PATCH/donations-embed.js[.map]   → exact-version bundle
 *   /sri/vMAJOR.MINOR.PATCH.json                   → SRI manifest
 *   /sbom/vMAJOR.MINOR.PATCH.json                  → SBOM
 *   /vMAJOR.js  /vMAJOR/donations-embed.js         → "latest GA in v<MAJOR>"
 *                                                    (resolved via latest/v<MAJOR>.txt)
 *   /vMAJOR.MINOR.PATCH/give  /vMAJOR/give         → the give frame: a page that boots
 *                                                    that version's bundle as the Give
 *                                                    panel inside a live-stream player
 *   anything else                                  → 404 {"error":"not found"}
 *
 * Cache policy:
 *   versioned paths → public, max-age=31536000, immutable  (1 year)
 *   major aliases   → public, max-age=300, s-maxage=300    (5 min, so promotes propagate)
 *
 * CORS: open. The bundle is intended to load from any host page.
 *
 * Error bodies never name the upstream storage / proxy / hosting vendor —
 * that surface area is reserved for internal logs only.
 */

export interface Env {
  BUNDLES: R2Bucket;
}

// =============================================================================
// Constants
// =============================================================================

const KEY_PREFIX = "donations-embed";
const BUNDLE_FILENAME = "donations-embed.js";
const SOURCEMAP_FILENAME = "donations-embed.js.map";

const CACHE_IMMUTABLE = "public, max-age=31536000, immutable";
const CACHE_ALIAS = "public, max-age=300, s-maxage=300";

const CONTENT_TYPE_JS = "application/javascript; charset=utf-8";
const CONTENT_TYPE_HTML = "text/html; charset=utf-8";
const GIVE_FRAME = "give";

// The give frame is framed by the live-stream player, which is itself framed
// by churches' own websites -- every ancestor is checked, so it must allow any.
// Script, frame and connect sources stay open: the card fields are the
// processor's own frames and scripts, loaded by the bundle.
const GIVE_FRAME_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "frame-ancestors *; object-src 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};
const CONTENT_TYPE_JSON = "application/json; charset=utf-8";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
};

// vMAJOR.MINOR.PATCH (semver core; no pre-release / build metadata)
const SEMVER_RE = /^v(\d+)\.(\d+)\.(\d+)$/;
// vMAJOR (alias prefix or .js shorthand)
const MAJOR_RE = /^v(\d+)$/;

// =============================================================================
// Worker entry
// =============================================================================

const worker: ExportedHandler<Env> = {
  async fetch(req, env): Promise<Response> {
    const method = req.method.toUpperCase();
    const url = new URL(req.url);
    const path = url.pathname;

    // CORS preflight — allow anywhere, never 404 a preflight even on
    // unknown paths (browsers may probe before the host reaches the right
    // cache key).
    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: { ...CORS_HEADERS },
      });
    }

    if (method !== "GET" && method !== "HEAD") {
      return jsonError(405, "method not allowed", method);
    }

    // Route the request.
    const route = matchRoute(path);
    if (!route) {
      return jsonError(404, "not found", method);
    }

    return handleRoute(route, method, env);
  },
};

export default worker;

// =============================================================================
// Routing
// =============================================================================

type Route =
  | { kind: "versioned-bundle"; version: string; filename: string }
  | { kind: "major-alias"; major: string }
  | { kind: "give-frame"; version: string }
  | { kind: "give-frame-alias"; major: string }
  | { kind: "sri"; version: string }
  | { kind: "sbom"; version: string };

function matchRoute(path: string): Route | null {
  // Strip leading slash; reject empty.
  if (!path.startsWith("/") || path.length < 2) return null;
  const segments = path.slice(1).split("/");

  // /vMAJOR.js  (alias shorthand)
  if (segments.length === 1) {
    const m = segments[0].match(/^v(\d+)\.js$/);
    if (m) return { kind: "major-alias", major: m[1] };
    return null;
  }

  // /sri/vX.Y.Z.json
  if (segments.length === 2 && segments[0] === "sri") {
    const m = segments[1].match(/^v(\d+\.\d+\.\d+)\.json$/);
    if (m) return { kind: "sri", version: m[1] };
    return null;
  }

  // /sbom/vX.Y.Z.json
  if (segments.length === 2 && segments[0] === "sbom") {
    const m = segments[1].match(/^v(\d+\.\d+\.\d+)\.json$/);
    if (m) return { kind: "sbom", version: m[1] };
    return null;
  }

  // /vMAJOR/donations-embed.js  (alias long form)
  if (segments.length === 2 && MAJOR_RE.test(segments[0]) && segments[1] === BUNDLE_FILENAME) {
    const major = segments[0].match(MAJOR_RE)![1];
    return { kind: "major-alias", major };
  }

  // /vMAJOR/give  and  /vMAJOR.MINOR.PATCH/give  (the give frame)
  if (segments.length === 2 && segments[1] === GIVE_FRAME) {
    if (MAJOR_RE.test(segments[0])) {
      return { kind: "give-frame-alias", major: segments[0].match(MAJOR_RE)![1] };
    }
    if (SEMVER_RE.test(segments[0])) {
      return { kind: "give-frame", version: segments[0].slice(1) };
    }
    return null;
  }

  // /vMAJOR.MINOR.PATCH/{donations-embed.js | donations-embed.js.map}
  if (segments.length === 2 && SEMVER_RE.test(segments[0])) {
    if (segments[1] !== BUNDLE_FILENAME && segments[1] !== SOURCEMAP_FILENAME) {
      return null;
    }
    // Strip the leading "v" so the version is "1.0.0" not "v1.0.0".
    const version = segments[0].slice(1);
    return { kind: "versioned-bundle", version, filename: segments[1] };
  }

  return null;
}

// =============================================================================
// Handlers
// =============================================================================

async function handleRoute(route: Route, method: string, env: Env): Promise<Response> {
  switch (route.kind) {
    case "versioned-bundle":
      return serveBundle(env, route.version, route.filename, method, /*alias=*/ false);

    case "major-alias": {
      const version = await resolveLatest(env, route.major);
      if (!version) {
        return jsonError(503, "service unavailable", method);
      }
      return serveBundle(env, version, BUNDLE_FILENAME, method, /*alias=*/ true);
    }

    case "give-frame":
      return serveGiveFrame(env, route.version, method, /*alias=*/ false);

    case "give-frame-alias": {
      const version = await resolveLatest(env, route.major);
      if (!version) {
        return jsonError(503, "service unavailable", method);
      }
      return serveGiveFrame(env, version, method, /*alias=*/ true);
    }

    case "sri":
      return serveJsonAsset(env, `${KEY_PREFIX}/sri/v${route.version}.json`, method);

    case "sbom":
      return serveJsonAsset(env, `${KEY_PREFIX}/sbom/v${route.version}.json`, method);
  }
}

async function resolveLatest(env: Env, major: string): Promise<string | null> {
  const obj = await env.BUNDLES.get(`${KEY_PREFIX}/latest/v${major}.txt`);
  if (!obj) return null;
  const raw = (await obj.text()).trim();
  // Validate it parses as semver core; refuse to resolve garbage so a
  // corrupted pointer can't pivot the alias to an arbitrary R2 key.
  if (!/^\d+\.\d+\.\d+$/.test(raw)) return null;
  // Major must agree.
  if (raw.split(".")[0] !== major) return null;
  return raw;
}

async function serveBundle(
  env: Env,
  version: string,
  filename: string,
  method: string,
  alias: boolean,
): Promise<Response> {
  const key = `${KEY_PREFIX}/v${version}/${filename}`;
  const obj = await env.BUNDLES.get(key);
  if (!obj) {
    // For major-alias the latest pointer pointed at a missing version — that's
    // a release-pipeline race / outage, return 503 so clients retry.
    if (alias) return jsonError(503, "service unavailable", method);
    return jsonError(404, "not found", method);
  }

  const body = method === "HEAD" ? null : obj.body;
  const contentType = filename.endsWith(".map") ? CONTENT_TYPE_JSON : CONTENT_TYPE_JS;

  return new Response(body, {
    status: 200,
    headers: buildHeaders({
      contentType,
      cacheControl: alias ? CACHE_ALIAS : CACHE_IMMUTABLE,
      etag: obj.httpEtag,
      lastModified: obj.uploaded.toUTCString(),
      contentLength: obj.size,
    }),
  });
}

/**
 * The give frame for one version: a page holding nothing but that version's
 * bundle, marked `data-flock-give-frame` so it boots as the Give panel (see
 * node/donations-sdk/src/give-frame.ts). It reads its session from the
 * address's fragment, which never reaches this Worker. The bundle carries
 * its SRI hash when the version's manifest has one.
 */
async function serveGiveFrame(env: Env, version: string, method: string, alias: boolean): Promise<Response> {
  const bundle = await env.BUNDLES.head(`${KEY_PREFIX}/v${version}/${BUNDLE_FILENAME}`);
  if (!bundle) {
    if (alias) return jsonError(503, "service unavailable", method);
    return jsonError(404, "not found", method);
  }
  const integrity = await bundleIntegrity(env, version);
  const html = giveFrameHtml(version, integrity);
  const bytes = new TextEncoder().encode(html);
  const h = new Headers();
  h.set("Content-Type", CONTENT_TYPE_HTML);
  h.set("Cache-Control", alias ? CACHE_ALIAS : CACHE_IMMUTABLE);
  h.set("Content-Length", String(bytes.byteLength));
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) h.set(k, v);
  for (const [k, v] of Object.entries(GIVE_FRAME_HEADERS)) h.set(k, v);
  return new Response(method === "HEAD" ? null : bytes, { status: 200, headers: h });
}

/** The bundle's `sha384-…` from the version's SRI manifest, or null. */
async function bundleIntegrity(env: Env, version: string): Promise<string | null> {
  const obj = await env.BUNDLES.get(`${KEY_PREFIX}/sri/v${version}.json`);
  if (!obj) return null;
  try {
    const manifest = JSON.parse(await obj.text()) as Record<string, unknown>;
    const value = manifest[BUNDLE_FILENAME];
    return typeof value === "string" && /^sha(256|384|512)-[A-Za-z0-9+/=]+$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

function giveFrameHtml(version: string, integrity: string | null): string {
  const sri = integrity ? ` integrity="${integrity}" crossorigin="anonymous"` : "";
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    "<title>Give</title>",
    "<style>html,body{margin:0;min-height:100%}body{font-family:system-ui,-apple-system,sans-serif;background:#fff;color:#0a0a0a}@media (prefers-color-scheme:dark){body{background:#0a0a0a;color:#fafafa}}</style>",
    "</head>",
    "<body>",
    `<script src="/v${version}/${BUNDLE_FILENAME}" data-flock-give-frame${sri}></script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

async function serveJsonAsset(env: Env, key: string, method: string): Promise<Response> {
  const obj = await env.BUNDLES.get(key);
  if (!obj) return jsonError(404, "not found", method);

  const body = method === "HEAD" ? null : obj.body;

  return new Response(body, {
    status: 200,
    headers: buildHeaders({
      contentType: CONTENT_TYPE_JSON,
      cacheControl: CACHE_IMMUTABLE,
      etag: obj.httpEtag,
      lastModified: obj.uploaded.toUTCString(),
      contentLength: obj.size,
    }),
  });
}

// =============================================================================
// Helpers
// =============================================================================

interface HeaderOpts {
  contentType: string;
  cacheControl: string;
  etag: string;
  lastModified: string;
  contentLength: number;
}

function buildHeaders(opts: HeaderOpts): Headers {
  const h = new Headers();
  h.set("Content-Type", opts.contentType);
  h.set("Cache-Control", opts.cacheControl);
  h.set("ETag", opts.etag);
  h.set("Last-Modified", opts.lastModified);
  h.set("Content-Length", String(opts.contentLength));
  for (const [k, v] of Object.entries(CORS_HEADERS)) h.set(k, v);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) h.set(k, v);
  return h;
}

function jsonError(status: number, message: string, method: string): Response {
  // HEAD must not include a body per RFC 9110 §6.4.2 — even on errors. We
  // still set Content-Length to what the body would have been so clients
  // get a useful header.
  const body = JSON.stringify({ error: message });
  return new Response(method === "HEAD" ? null : body, {
    status,
    headers: {
      "Content-Type": CONTENT_TYPE_JSON,
      "Cache-Control": "no-store",
      "Content-Length": String(new TextEncoder().encode(body).byteLength),
      ...CORS_HEADERS,
    },
  });
}
