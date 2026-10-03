/**
 * Unit tests for the donations-embed CDN router Worker.
 *
 * Tests cover the full URL contract documented in README.md:
 *   - /vMAJOR.MINOR.PATCH/donations-embed.js  → immutable bundle from R2
 *   - /vMAJOR.MINOR.PATCH/donations-embed.js.map → immutable sourcemap
 *   - /vMAJOR.js                              → major-line alias (CNAME-style)
 *   - /vMAJOR/donations-embed.js              → major-line alias (long form)
 *   - /sri/vMAJOR.MINOR.PATCH.json            → SRI manifest
 *   - /sbom/vMAJOR.MINOR.PATCH.json           → SBOM
 *   - everything else                         → 404 with generic JSON body
 *
 * The fake R2 bucket below mirrors the production layout described in README.md.
 */

import { describe, it, expect, beforeEach } from "vitest";
import worker from "./index";

// ---------------------------------------------------------------------------
// Fake R2 bucket — implements the subset of R2Bucket used by the Worker.
// ---------------------------------------------------------------------------

interface FakeR2Object {
  body: ArrayBuffer;
  contentType: string;
  etag: string;
  uploaded: Date;
}

class FakeR2Bucket {
  private objects = new Map<string, FakeR2Object>();

  async put(
    key: string,
    body: string | ArrayBuffer,
    opts?: { httpMetadata?: { contentType?: string } },
  ): Promise<void> {
    const arrayBuf: ArrayBuffer =
      typeof body === "string"
        ? // copy into a fresh ArrayBuffer to avoid SharedArrayBuffer typing
          (() => {
            const bytes = new TextEncoder().encode(body);
            const out = new ArrayBuffer(bytes.byteLength);
            new Uint8Array(out).set(bytes);
            return out;
          })()
        : body;
    const etag = `"${await sha256Hex(arrayBuf)}"`;
    this.objects.set(key, {
      body: arrayBuf,
      contentType: opts?.httpMetadata?.contentType ?? "application/octet-stream",
      etag,
      uploaded: new Date("2026-04-25T00:00:00.000Z"),
    });
  }

  async get(key: string): Promise<FakeR2ObjectResponse | null> {
    const o = this.objects.get(key);
    if (!o) return null;
    return new FakeR2ObjectResponse(o);
  }

  async head(key: string): Promise<FakeR2ObjectMetadata | null> {
    const o = this.objects.get(key);
    if (!o) return null;
    return {
      key,
      size: o.body.byteLength,
      etag: o.etag,
      httpEtag: o.etag,
      uploaded: o.uploaded,
      httpMetadata: { contentType: o.contentType },
    };
  }
}

interface FakeR2ObjectMetadata {
  key: string;
  size: number;
  etag: string;
  httpEtag: string;
  uploaded: Date;
  httpMetadata: { contentType: string };
}

class FakeR2ObjectResponse implements FakeR2ObjectMetadata {
  key = "";
  size: number;
  etag: string;
  httpEtag: string;
  uploaded: Date;
  httpMetadata: { contentType: string };
  private body: ArrayBuffer;

  constructor(o: FakeR2Object) {
    this.size = o.body.byteLength;
    this.etag = o.etag;
    this.httpEtag = o.etag;
    this.uploaded = o.uploaded;
    this.httpMetadata = { contentType: o.contentType };
    this.body = o.body;
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return this.body;
  }

  async text(): Promise<string> {
    return new TextDecoder().decode(this.body);
  }

  writeHttpMetadata(headers: Headers): void {
    headers.set("Content-Type", this.httpMetadata.contentType);
  }
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const BUNDLE_V1_0_0 = "/* donations-embed v1.0.0 stub */ console.log('1.0.0');";
const BUNDLE_V1_0_1 = "/* donations-embed v1.0.1 stub */ console.log('1.0.1');";
const SOURCEMAP_V1_0_0 = JSON.stringify({ version: 3, sources: ["src/index.ts"], mappings: "" });
const SRI_MANIFEST_V1_0_0 = JSON.stringify({ "donations-embed.js": "sha384-deadbeef" });
const SBOM_V1_0_0 = JSON.stringify({ bomFormat: "CycloneDX", specVersion: "1.5", components: [] });

async function seedBucket(bucket: FakeR2Bucket): Promise<void> {
  await bucket.put("donations-embed/v1.0.0/donations-embed.js", BUNDLE_V1_0_0, {
    httpMetadata: { contentType: "application/javascript" },
  });
  await bucket.put("donations-embed/v1.0.0/donations-embed.js.map", SOURCEMAP_V1_0_0, {
    httpMetadata: { contentType: "application/json" },
  });
  await bucket.put("donations-embed/v1.0.1/donations-embed.js", BUNDLE_V1_0_1, {
    httpMetadata: { contentType: "application/javascript" },
  });
  await bucket.put("donations-embed/sri/v1.0.0.json", SRI_MANIFEST_V1_0_0, {
    httpMetadata: { contentType: "application/json" },
  });
  await bucket.put("donations-embed/sbom/v1.0.0.json", SBOM_V1_0_0, {
    httpMetadata: { contentType: "application/json" },
  });
  // latest pointer for v1: 1.0.1
  await bucket.put("donations-embed/latest/v1.txt", "1.0.1", {
    httpMetadata: { contentType: "text/plain" },
  });
}

function makeEnv(bucket: FakeR2Bucket): { BUNDLES: unknown } {
  return { BUNDLES: bucket };
}

function fetch(req: Request, env: { BUNDLES: unknown }): Promise<Response> {
  // The real Worker signature is fetch(req, env, ctx). We pass an inert ctx.
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
  // worker.fetch on ExportedHandler has a stricter Request type
  // (IncomingRequestCfProperties); cast through unknown to side-step the
  // discrepancy in unit tests where we don't have a real edge runtime.
  const handler = worker.fetch as unknown as (
    req: Request,
    env: unknown,
    ctx: unknown,
  ) => Promise<Response>;
  return handler(req, env, ctx);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("donations-embed CDN router", () => {
  let bucket: FakeR2Bucket;
  let env: { BUNDLES: unknown };

  beforeEach(async () => {
    bucket = new FakeR2Bucket();
    await seedBucket(bucket);
    env = makeEnv(bucket);
  });

  describe("versioned bundle (immutable)", () => {
    it("serves the bundle for a versioned path", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js"), env);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(BUNDLE_V1_0_0);
    });

    it("sets long-lived immutable Cache-Control on versioned paths", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js"), env);
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    });

    it("sets the application/javascript Content-Type on bundle paths", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js"), env);
      expect(res.headers.get("Content-Type")).toBe("application/javascript; charset=utf-8");
    });

    it("propagates etag from R2", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js"), env);
      expect(res.headers.get("ETag")).toBeTruthy();
    });

    it("serves sourcemaps for versioned paths", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js.map"), env);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(SOURCEMAP_V1_0_0);
    });

    it("returns 404 for a non-existent version", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v9.9.9/donations-embed.js"), env);
      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body).toEqual({ error: "not found" });
    });
  });

  describe("major-line alias", () => {
    it("/v1.js resolves to the latest 1.x bundle", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v1.js"), env);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(BUNDLE_V1_0_1);
    });

    it("/v1/donations-embed.js resolves to the latest 1.x bundle", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v1/donations-embed.js"), env);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(BUNDLE_V1_0_1);
    });

    it("uses a short cache for major aliases so promotes propagate fast", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v1.js"), env);
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=300, s-maxage=300");
    });

    it("returns 503 when the latest pointer is missing for that major", async () => {
      // No v2.txt seeded
      const res = await fetch(new Request("https://embed.1stflock.com/v2.js"), env);
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body).toEqual({ error: "service unavailable" });
    });

    it("returns 503 if the pointer exists but the resolved bundle is missing", async () => {
      await bucket.put("donations-embed/latest/v3.txt", "3.0.0", {
        httpMetadata: { contentType: "text/plain" },
      });
      // No actual donations-embed/v3.0.0/donations-embed.js seeded
      const res = await fetch(new Request("https://embed.1stflock.com/v3.js"), env);
      expect(res.status).toBe(503);
    });
  });

  describe("SRI and SBOM endpoints", () => {
    it("/sri/v1.0.0.json returns the SRI manifest as JSON", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/sri/v1.0.0.json"), env);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
      expect(await res.text()).toBe(SRI_MANIFEST_V1_0_0);
    });

    it("/sbom/v1.0.0.json returns the SBOM as JSON", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/sbom/v1.0.0.json"), env);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
      expect(await res.text()).toBe(SBOM_V1_0_0);
    });

    it("/sri/v9.9.9.json returns 404 when missing", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/sri/v9.9.9.json"), env);
      expect(res.status).toBe(404);
    });

    it("uses long immutable cache for SRI/SBOM (they're versioned)", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/sri/v1.0.0.json"), env);
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    });
  });

  describe("CORS", () => {
    it("includes Access-Control-Allow-Origin: * on bundle responses", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js"), env);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    });

    it("OPTIONS request returns CORS headers and 204", async () => {
      const res = await fetch(
        new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js", { method: "OPTIONS" }),
        env,
      );
      expect(res.status).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("GET");
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("HEAD");
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("OPTIONS");
    });

    it("OPTIONS request to an unknown path still returns CORS preflight (204)", async () => {
      // The bundle is loaded by browsers; a CORS preflight should not 404.
      const res = await fetch(
        new Request("https://embed.1stflock.com/unknown", { method: "OPTIONS" }),
        env,
      );
      expect(res.status).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    });
  });

  describe("HEAD requests", () => {
    it("returns headers without a body for versioned bundle", async () => {
      const res = await fetch(
        new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js", { method: "HEAD" }),
        env,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/javascript; charset=utf-8");
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
      expect(res.headers.get("ETag")).toBeTruthy();
      // Body should be empty / null for HEAD
      const text = await res.text();
      expect(text).toBe("");
    });

    it("HEAD on a missing bundle returns 404 with no body", async () => {
      const res = await fetch(
        new Request("https://embed.1stflock.com/v9.9.9/donations-embed.js", { method: "HEAD" }),
        env,
      );
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
    });
  });

  describe("disallowed methods", () => {
    it("rejects PUT with 405", async () => {
      const res = await fetch(
        new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js", { method: "PUT" }),
        env,
      );
      expect(res.status).toBe(405);
    });

    it("rejects POST with 405", async () => {
      const res = await fetch(
        new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js", { method: "POST" }),
        env,
      );
      expect(res.status).toBe(405);
    });

    it("rejects DELETE with 405", async () => {
      const res = await fetch(
        new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js", { method: "DELETE" }),
        env,
      );
      expect(res.status).toBe(405);
    });
  });

  describe("path validation", () => {
    it("returns 404 for unmapped paths", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/anything"), env);
      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body).toEqual({ error: "not found" });
    });

    it("returns 404 for the root path", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/"), env);
      expect(res.status).toBe(404);
    });

    it("rejects path traversal attempts", async () => {
      const res = await fetch(
        new Request("https://embed.1stflock.com/v1.0.0/../latest/v1.txt"),
        env,
      );
      // URL parser collapses ../ before our handler ever sees it; the
      // resolved path /latest/v1.txt is not in our route table → 404.
      expect(res.status).toBe(404);
    });

    it("rejects malformed version strings", async () => {
      const res = await fetch(
        new Request("https://embed.1stflock.com/v1.foo.bar/donations-embed.js"),
        env,
      );
      expect(res.status).toBe(404);
    });

    it("rejects non-bundle filenames in versioned dirs", async () => {
      const res = await fetch(
        new Request("https://embed.1stflock.com/v1.0.0/secret.txt"),
        env,
      );
      expect(res.status).toBe(404);
    });

    it("never leaks third-party provider names in error bodies", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/totally-unknown"), env);
      const body = await res.text();
      const lower = body.toLowerCase();
      expect(lower).not.toContain("cloudflare");
      expect(lower).not.toContain("worker");
      expect(lower).not.toContain("r2");
      expect(lower).not.toContain("bucket");
    });
  });

  describe("content type defaults", () => {
    it("defaults .js to application/javascript even if R2 metadata is wrong", async () => {
      // Re-seed v1.0.0 bundle with a wrong content-type to confirm we
      // don't blindly trust R2 metadata for security-sensitive content types.
      await bucket.put("donations-embed/v1.0.0/donations-embed.js", BUNDLE_V1_0_0, {
        httpMetadata: { contentType: "text/html" },
      });
      const res = await fetch(new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js"), env);
      expect(res.headers.get("Content-Type")).toBe("application/javascript; charset=utf-8");
    });
  });

  describe("X-Content-Type-Options", () => {
    it("sets nosniff on bundle responses", async () => {
      const res = await fetch(new Request("https://embed.1stflock.com/v1.0.0/donations-embed.js"), env);
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    });
  });

  describe("the give frame (the Give panel inside a live-stream player)", () => {
    it("serves a page that boots the exact bundle, with its integrity", async () => {
      const res = await fetch(new Request("https://sandbox.payments.1stflock.com/v1.0.0/give"), env);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
      const html = await res.text();
      expect(html).toContain('<script src="/v1.0.0/donations-embed.js" data-flock-give-frame');
      expect(html).toContain('integrity="sha384-deadbeef"');
      expect(html).toContain('crossorigin="anonymous"');
    });

    it("resolves the major line to the latest version, briefly cached", async () => {
      const res = await fetch(new Request("https://payments.1stflock.com/v1/give"), env);
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("public, max-age=300, s-maxage=300");
      const html = await res.text();
      expect(html).toContain('<script src="/v1.0.1/donations-embed.js" data-flock-give-frame');
      // No integrity manifest for 1.0.1: the script still loads, without one.
      expect(html).not.toContain("integrity=");
    });

    it("may be framed by any page -- the player sits inside churches' own sites -- and leaks no referrer", async () => {
      const res = await fetch(new Request("https://payments.1stflock.com/v1.0.0/give"), env);
      const csp = res.headers.get("Content-Security-Policy") ?? "";
      expect(csp).toContain("frame-ancestors *");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'none'");
      expect(res.headers.get("X-Frame-Options")).toBeNull();
      expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    });

    it("names nothing of the platform and links nowhere", async () => {
      const html = await (await fetch(new Request("https://payments.1stflock.com/v1.0.0/give"), env)).text();
      expect(html).not.toMatch(/1st\s*flock|1stflock|<a\s/i);
      expect(html).toContain("<title>Give</title>");
      expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    });

    it("is 404 for a version that was never published", async () => {
      const res = await fetch(new Request("https://payments.1stflock.com/v9.9.9/give"), env);
      expect(res.status).toBe(404);
    });

    it("is 503 when the major line points at nothing", async () => {
      const res = await fetch(new Request("https://payments.1stflock.com/v3/give"), env);
      expect(res.status).toBe(503);
    });

    it("answers HEAD without a body", async () => {
      const res = await fetch(new Request("https://payments.1stflock.com/v1.0.0/give", { method: "HEAD" }), env);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("");
    });

    it.each(["/v1.0.0/give/", "/v1.0.0/give.html", "/v1.0/give", "/give", "/v1.0.0/give/x"])(
      "does not serve %s",
      async (path) => {
        const res = await fetch(new Request(`https://payments.1stflock.com${path}`), env);
        expect(res.status).toBe(404);
      },
    );
  });
});
