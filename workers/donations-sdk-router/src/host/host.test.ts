/**
 * The router's host: the bucket adapter and its cache, the URL the router is
 * shown, and the router served end to end over HTTP.
 */

import type { AddressInfo } from "node:net";
import type { IncomingMessage, Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { GetObjectCommand, HeadObjectCommand, NoSuchKey } from "@aws-sdk/client-s3";
import worker from "../index";
import { POINTER_TTL_MS, R2Bundles, type BundleMetadata, type BundleObject, type Bundles } from "./bundles";
import { createRouterServer, requestUrl } from "./server";

// ---------------------------------------------------------------------------
// The bucket adapter
// ---------------------------------------------------------------------------

/** Stands in for the S3 client: answers from a map and counts calls. */
function fakeClient(objects: Map<string, string>) {
  const calls: string[] = [];
  return {
    calls,
    client: {
      send: (async (cmd: GetObjectCommand | HeadObjectCommand) => {
        const key = cmd.input.Key!;
        calls.push(`${cmd instanceof GetObjectCommand ? "get" : "head"} ${key}`);
        const value = objects.get(key);
        if (value === undefined) throw new NoSuchKey({ message: "missing", $metadata: {} });
        const bytes = new TextEncoder().encode(value);
        return {
          ETag: `"etag-${key}"`,
          LastModified: new Date("2026-10-01T00:00:00Z"),
          ContentLength: bytes.byteLength,
          Body: { transformToByteArray: async () => bytes },
        };
      }) as never,
    },
  };
}

function bundlesOver(objects: Map<string, string>, now: () => number = Date.now) {
  const fake = fakeClient(objects);
  const bundles = new R2Bundles({ accountId: "a", bucket: "b", accessKeyId: "k", secretAccessKey: "s", client: fake.client, now });
  return { bundles, calls: fake.calls };
}

describe("the bucket adapter", () => {
  it("serves a versioned object from memory after the first read", async () => {
    const { bundles, calls } = bundlesOver(new Map([["donations-embed/v1.2.3/donations-embed.js", "bundle"]]));

    const first = await bundles.get("donations-embed/v1.2.3/donations-embed.js");
    const second = await bundles.get("donations-embed/v1.2.3/donations-embed.js");

    expect(await first!.text()).toBe("bundle");
    expect(await second!.text()).toBe("bundle");
    expect(calls).toEqual(["get donations-embed/v1.2.3/donations-embed.js"]);
  });

  it("gives a fresh body stream on every read, with the binding's metadata", async () => {
    const { bundles } = bundlesOver(new Map([["k/v1.0.0/a.js", "abc"]]));
    const obj = (await bundles.get("k/v1.0.0/a.js"))!;
    const read = async (o: BundleObject) => new Response(o.body).text();
    expect(await read(obj)).toBe("abc");
    expect(await read(obj)).toBe("abc");
    expect(obj.size).toBe(3);
    expect(obj.httpEtag).toBe('"etag-k/v1.0.0/a.js"');
    expect(obj.uploaded.toISOString()).toBe("2026-10-01T00:00:00.000Z");
  });

  it("re-reads the major-version pointer once it is older than its TTL", async () => {
    let t = 1_000_000;
    const objects = new Map([["donations-embed/latest/v1.txt", "1.6.2"]]);
    const { bundles, calls } = bundlesOver(objects, () => t);

    expect(await (await bundles.get("donations-embed/latest/v1.txt"))!.text()).toBe("1.6.2");
    objects.set("donations-embed/latest/v1.txt", "1.7.0");
    t += POINTER_TTL_MS - 1;
    expect(await (await bundles.get("donations-embed/latest/v1.txt"))!.text()).toBe("1.6.2");
    t += 2;
    expect(await (await bundles.get("donations-embed/latest/v1.txt"))!.text()).toBe("1.7.0");
    expect(calls.filter((c) => c.endsWith("latest/v1.txt"))).toHaveLength(2);
  });

  it("never remembers a key as missing: a release can publish it a moment later", async () => {
    const objects = new Map<string, string>();
    const { bundles, calls } = bundlesOver(objects);

    expect(await bundles.get("donations-embed/v9.9.9/donations-embed.js")).toBeNull();
    objects.set("donations-embed/v9.9.9/donations-embed.js", "new");
    expect(await (await bundles.get("donations-embed/v9.9.9/donations-embed.js"))!.text()).toBe("new");
    expect(calls).toHaveLength(2);
  });

  it("answers head() from memory when the object has been read, and from the bucket otherwise", async () => {
    const { bundles, calls } = bundlesOver(new Map([["k/v1.0.0/a.js", "abc"], ["k/v1.0.0/b.js", "de"]]));
    await bundles.get("k/v1.0.0/a.js");
    expect((await bundles.head("k/v1.0.0/a.js"))!.size).toBe(3);
    expect((await bundles.head("k/v1.0.0/b.js"))!.size).toBe(2);
    expect(await bundles.head("k/v1.0.0/missing.js")).toBeNull();
    expect(calls).toEqual(["get k/v1.0.0/a.js", "head k/v1.0.0/b.js", "head k/v1.0.0/missing.js"]);
  });

  it("lets a failure other than a missing key through", async () => {
    const bundles = new R2Bundles({
      accountId: "a", bucket: "b", accessKeyId: "k", secretAccessKey: "s",
      client: { send: (async () => { throw Object.assign(new Error("Access Denied"), { name: "AccessDenied" }); }) as never },
    });
    await expect(bundles.get("x")).rejects.toThrow("Access Denied");
  });
});

// ---------------------------------------------------------------------------
// The URL the router sees
// ---------------------------------------------------------------------------

describe("the URL the router sees", () => {
  const req = (host: string | undefined, url: string) => ({ headers: host ? { host } : {}, url }) as IncomingMessage;

  it("is the public hostname from Host, over https", () => {
    const url = requestUrl(req("payments.1stflock.com", "/v1/give?x=1"));
    expect(url.href).toBe("https://payments.1stflock.com/v1/give?x=1");
    expect(url.hostname).toBe("payments.1stflock.com");
  });

  it("lower-cases the host, as the edge did", () => {
    expect(requestUrl(req("Sandbox.Payments.1stflock.com", "/v1.js")).hostname).toBe("sandbox.payments.1stflock.com");
  });

  it("keeps loopback on http for local development", () => {
    expect(requestUrl(req("localhost:8080", "/")).protocol).toBe("http:");
  });
});

// ---------------------------------------------------------------------------
// The router served over HTTP
// ---------------------------------------------------------------------------

class MemoryBundles implements Bundles {
  constructor(private readonly objects: Record<string, string>) {}
  private meta(v: string): BundleMetadata {
    return { size: new TextEncoder().encode(v).byteLength, httpEtag: '"e"', uploaded: new Date("2026-10-01T00:00:00Z") };
  }
  async get(key: string): Promise<BundleObject | null> {
    const v = this.objects[key];
    if (v === undefined) return null;
    return { ...this.meta(v), body: new Response(v).body!, text: async () => v };
  }
  async head(key: string): Promise<BundleMetadata | null> {
    const v = this.objects[key];
    return v === undefined ? null : this.meta(v);
  }
}

// As node/donations-sdk/scripts/compute-sri.mjs writes it.
const SRI = JSON.stringify({ integrity: "sha384-" + "A".repeat(64) });
const PUBLISHED = {
  "donations-embed/latest/v1.txt": "1.6.2",
  "donations-embed/v1.6.2/donations-embed.js": "console.log('donations');",
  "donations-embed/sri/v1.6.2.json": SRI,
};

let server: Server | undefined;

async function serve(bundles: Bundles): Promise<string> {
  server = createRouterServer(worker, bundles);
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Sends the request as the load balancer would: to the pod, Host preserved. */
async function get(base: string, path: string, host: string, method = "GET"): Promise<Response> {
  const { request } = await import("node:http");
  return new Promise((resolve, reject) => {
    const r = request(`${base}${path}`, { method, headers: { host } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") headers.set(k, v);
        resolve(new Response(method === "HEAD" ? null : Buffer.concat(chunks), { status: res.statusCode, headers }));
      });
    });
    r.on("error", reject);
    r.end();
  });
}

afterEach(async () => {
  if (server) await new Promise((r) => server!.close(r));
  server = undefined;
});

describe("the router behind the host", () => {
  it("serves the major alias with the alias cache lifetime", async () => {
    const base = await serve(new MemoryBundles(PUBLISHED));
    const res = await get(base, "/v1.js", "payments.1stflock.com");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("javascript");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300, s-maxage=300");
    expect(await res.text()).toBe("console.log('donations');");
  });

  it("answers HEAD with the headers and no body", async () => {
    const base = await serve(new MemoryBundles(PUBLISHED));
    const res = await get(base, "/v1.6.2/donations-embed.js", "embed.1stflock.com", "HEAD");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(await res.text()).toBe("");
  });

  it("serves the live give frame on payments, with a fresh nonce each time", async () => {
    const base = await serve(new MemoryBundles(PUBLISHED));
    const a = await get(base, "/v1/give", "payments.1stflock.com");
    const b = await get(base, "/v1/give", "payments.1stflock.com");
    expect(a.status).toBe(200);
    expect(a.headers.get("content-type")).toContain("text/html");
    const csp = a.headers.get("content-security-policy")!;
    expect(csp).toContain("frame-ancestors https:");
    expect(csp).toContain("https://api.1stflock.com");
    expect(csp).not.toBe(b.headers.get("content-security-policy"));
    expect(await a.text()).toContain('src="/v1.6.2/donations-embed.js"');
  });

  it("serves the sandbox give frame on sandbox.payments, against the sandbox APIs", async () => {
    const base = await serve(new MemoryBundles(PUBLISHED));
    const res = await get(base, "/v1/give", "sandbox.payments.1stflock.com");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("https://api.dev.1stflock.com");
  });

  it("does not serve the give frame on the legacy embed host", async () => {
    const base = await serve(new MemoryBundles(PUBLISHED));
    expect((await get(base, "/v1/give", "embed.1stflock.com")).status).toBe(404);
  });

  it("answers /health without touching the bucket", async () => {
    const base = await serve(new MemoryBundles({}));
    const res = await get(base, "/health", "10.0.0.1:8080");
    expect(res.status).toBe(200);
  });

  it("answers /healthz with the version v1 serves", async () => {
    const base = await serve(new MemoryBundles(PUBLISHED));
    const res = await get(base, "/healthz", "embed.1stflock.com");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", v1: "1.6.2" });
  });

  it("fails /healthz when the alias points at a bundle that is not there", async () => {
    const base = await serve(new MemoryBundles({ "donations-embed/latest/v1.txt": "1.9.0" }));
    expect((await get(base, "/healthz", "embed.1stflock.com")).status).toBe(503);
  });
});
