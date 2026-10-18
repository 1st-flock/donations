/**
 * donations-embed CDN router.
 *
 * Serves the donations-embed JS bundle (and its accompanying SRI manifests
 * and SBOMs) at immutable, versioned URLs, and the give frame, from
 * `embed.`, `payments.` and `sandbox.payments.1stflock.com`. A `fetch` handler,
 * as it was when this ran as a Cloudflare Worker; src/host runs it as an HTTP
 * service in Kubernetes.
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
 *                                                    (payments + sandbox.payments hosts only;
 *                                                    policy: give-frame-policy.ts)
 *   anything else                                  → 404 {"error":"not found"}
 *
 * Cache policy:
 *   versioned paths → public, max-age=31536000, immutable  (1 year)
 *   major aliases   → public, max-age=300, s-maxage=300    (5 min, so promotes propagate)
 *   the give frame  → no-store (its policy carries a per-response nonce)
 *
 * CORS: open. The bundle is intended to load from any host page.
 *
 * Error bodies never name the upstream storage / proxy / hosting vendor —
 * that surface area is reserved for internal logs only.
 */

import {
  GIVE_FRAME_PAGE_STYLE,
  type GiveFrameEnvironment,
  giveFrameEnvironment,
  giveFramePolicy,
  manifestStyleHashes,
  newNonce,
} from "./give-frame-policy";

import type { Bundles } from "./host/bundles";

export interface Env {
  BUNDLES: Bundles;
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

// The give frame takes card details. Its Content-Security-Policy is built per
// response (a fresh nonce) and per host (live / sandbox) in give-frame-policy.ts,
// which also holds the inventory of every script and frame it allows.
const GIVE_FRAME_HEADERS: Record<string, string> = {
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  // A nonce is per response: neither the browser nor a cache may reuse the page.
  "Cache-Control": "no-store",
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

const worker = {
  async fetch(req: Request, env: Env): Promise<Response> {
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

    return handleRoute(route, method, env, url.hostname);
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

async function handleRoute(route: Route, method: string, env: Env, hostname: string): Promise<Response> {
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
    case "give-frame-alias": {
      // Only the payments hosts (and this computer) serve the give frame: each
      // has its own policy. The legacy embed host has none, so it has no frame.
      const giveEnv = giveFrameEnvironment(hostname);
      if (giveEnv === null) return jsonError(404, "not found", method);
      if (route.kind === "give-frame") {
        return serveGiveFrame(env, giveEnv, route.version, method, /*alias=*/ false);
      }
      const version = await resolveLatest(env, route.major);
      if (!version) {
        return jsonError(503, "service unavailable", method);
      }
      return serveGiveFrame(env, giveEnv, version, method, /*alias=*/ true);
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
 * address's fragment, which never reaches this Worker.
 *
 * Served only for a version whose SRI manifest is present and well-formed: the
 * bundle runs with its integrity hash, and the manifest's inline-style hashes
 * go into the policy. Without them the frame could not render under its
 * policy, so it is not served (404; 503 for the major alias, as for a missing
 * bundle).
 */
async function serveGiveFrame(
  env: Env,
  giveEnv: GiveFrameEnvironment,
  version: string,
  method: string,
  alias: boolean,
): Promise<Response> {
  const bundle = await env.BUNDLES.head(`${KEY_PREFIX}/v${version}/${BUNDLE_FILENAME}`);
  const manifest = bundle ? await readManifest(env, version) : null;
  const integrity = manifest ? bundleIntegrity(manifest) : null;
  if (!bundle || !manifest || !integrity) {
    if (alias) return jsonError(503, "service unavailable", method);
    return jsonError(404, "not found", method);
  }
  const nonce = newNonce();
  const html = giveFrameHtml(version, integrity, nonce);
  const bytes = new TextEncoder().encode(html);
  const h = new Headers();
  h.set("Content-Type", CONTENT_TYPE_HTML);
  h.set("Content-Length", String(bytes.byteLength));
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) h.set(k, v);
  for (const [k, v] of Object.entries(GIVE_FRAME_HEADERS)) h.set(k, v);
  h.set("Content-Security-Policy", giveFramePolicy(giveEnv, nonce, manifestStyleHashes(manifest)));
  return new Response(method === "HEAD" ? null : bytes, { status: 200, headers: h });
}

/** The version's SRI manifest (node/donations-sdk/scripts/compute-sri.mjs), or null. */
async function readManifest(env: Env, version: string): Promise<Record<string, unknown> | null> {
  const obj = await env.BUNDLES.get(`${KEY_PREFIX}/sri/v${version}.json`);
  if (!obj) return null;
  try {
    const manifest = JSON.parse(await obj.text()) as unknown;
    return manifest !== null && typeof manifest === "object" && !Array.isArray(manifest)
      ? (manifest as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The bundle's `sha384-…` (the manifest's `integrity`, as compute-sri.mjs writes it), or null. */
function bundleIntegrity(manifest: Record<string, unknown>): string | null {
  const value = manifest.integrity;
  return typeof value === "string" && /^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : null;
}

function giveFrameHtml(version: string, integrity: string, nonce: string): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    "<title>Give</title>",
    `<style nonce="${nonce}">${GIVE_FRAME_PAGE_STYLE}</style>`,
    "</head>",
    "<body>",
    `<script src="/v${version}/${BUNDLE_FILENAME}" nonce="${nonce}" integrity="${integrity}" crossorigin="anonymous" data-flock-give-frame></script>`,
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
