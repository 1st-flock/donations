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
