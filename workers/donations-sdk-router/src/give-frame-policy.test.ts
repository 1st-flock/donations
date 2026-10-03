/**
 * The give frame takes card details: these tests fail the moment its policy
 * loosens. Any change to what the frame may load has to change the expected
 * policy below in the same commit -- which is where a reviewer sees it (PCI DSS
 * v4.0 6.4.3: every payment-page script authorised; 11.6.1: changes to the
 * payment page's security headers detected).
 */

import { describe, expect, it } from "vitest";
import {
  GIVE_FRAME_INVENTORY,
  type GiveFrameEnvironment,
  giveFrameEnvironment,
  giveFramePolicy,
  manifestStyleHashes,
  newNonce,
} from "./give-frame-policy";

const NONCE = "AAAAAAAAAAAAAAAAAAAAAA==";
const HASH = "sha256-J7q7by/7rywpTissKlHvK7i1TLg2DARQjPrZ4JzthOM=";
const ENVS: GiveFrameEnvironment[] = ["live", "sandbox", "local"];

function parse(policy: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of policy.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (!name) continue;
    expect(out.has(name), `directive ${name} appears once`).toBe(false);
    out.set(name, values);
  }
  return out;
}

describe("the give frame's policy, exactly", () => {
  // Golden copies. A change here is a change to what may run on a payment page.
  it("live", () => {
    expect(giveFramePolicy("live", NONCE, [HASH])).toBe(
      [
        "default-src 'none'",
        `script-src 'nonce-${NONCE}' https://staxjs.staxpayments.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://cdn.plaid.com/link/v2/stable/link-initialize.js`,
        `style-src 'nonce-${NONCE}' '${HASH}'`,
        `style-src-elem 'nonce-${NONCE}' '${HASH}'`,
        "style-src-attr 'unsafe-inline'",
        "connect-src https://api.1stflock.com https://www.google.com/recaptcha/ https://fattqueryprod.fattlabs.com https://apiprod.fattlabs.com https://production.plaid.com",
        "frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/ https://api.blockchyp.com https://cdn.plaid.com/",
        "img-src 'none'",
        "font-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
        "object-src 'none'",
        "frame-ancestors https:",
      ].join("; "),
    );
  });

  it("sandbox", () => {
    expect(giveFramePolicy("sandbox", NONCE, [HASH])).toBe(
      [
        "default-src 'none'",
        `script-src 'nonce-${NONCE}' https://staxjs.staxpayments.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://cdn.plaid.com/link/v2/stable/link-initialize.js`,
        `style-src 'nonce-${NONCE}' '${HASH}'`,
        `style-src-elem 'nonce-${NONCE}' '${HASH}'`,
        "style-src-attr 'unsafe-inline'",
        "connect-src https://api.dev.1stflock.com https://api-demo.1stflock.com https://www.google.com/recaptcha/ https://fattqueryprod.fattlabs.com https://apiprod.fattlabs.com https://sandbox.plaid.com",
        "frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/ https://test.blockchyp.com https://cdn.plaid.com/",
        "img-src 'none'",
        "font-src 'none'",
        "form-action 'none'",
        "base-uri 'none'",
        "object-src 'none'",
        "frame-ancestors https: http://localhost:* http://127.0.0.1:*",
      ].join("; "),
    );
  });
});

describe.each(ENVS)("the %s policy never loosens", (env) => {
  const policy = parse(giveFramePolicy(env, NONCE, [HASH]));
  const all = [...policy.entries()];

  it("denies by default and pins base, forms and plugins", () => {
    expect(policy.get("default-src")).toEqual(["'none'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'none'"]);
    expect(policy.get("form-action")).toEqual(["'none'"]);
    expect(policy.get("img-src")).toEqual(["'none'"]);
    expect(policy.get("font-src")).toEqual(["'none'"]);
  });

  it("never allows eval, inline script, hashed attributes or strict-dynamic", () => {
    for (const [name, values] of all) {
      expect(values, name).not.toContain("'unsafe-eval'");
      expect(values, name).not.toContain("'wasm-unsafe-eval'");
      expect(values, name).not.toContain("'unsafe-hashes'");
      expect(values, name).not.toContain("'strict-dynamic'");
      if (name !== "style-src-attr") expect(values, name).not.toContain("'unsafe-inline'");
    }
  });

  it("names no wildcard host and no bare scheme outside frame-ancestors", () => {
    for (const [name, values] of all) {
      for (const v of values) {
        expect(v, `${name} ${v}`).not.toBe("*");
        expect(v, `${name} ${v}`).not.toMatch(/^(https?|wss?):\/\/\*/);
        expect(v, `${name} ${v}`).not.toMatch(/^(data|blob|filesystem|javascript):$/);
        if (name !== "frame-ancestors") expect(v, `${name} ${v}`).not.toMatch(/^[a-z-]+:$/);
        // A port wildcard only on this computer's loopback, only for local work.
        if (v.includes("*")) {
          expect(env === "live" ? "" : v, `${name} ${v}`).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):\*$/);
        }
      }
    }
  });

  it("allows exactly one inline script: ours, by this response's nonce", () => {
    const script = policy.get("script-src")!;
    expect(script.filter((v) => v.startsWith("'")).sort()).toEqual([`'nonce-${NONCE}'`]);
    // Every other script source is an https address in the inventory.
    const third = script.filter((v) => !v.startsWith("'"));
    const inventory = GIVE_FRAME_INVENTORY.filter((e) => e.directives.includes("script-src")).map((e) => e.source);
    expect(third.every((v) => v.startsWith("https://") && inventory.includes(v))).toBe(true);
  });

  it("allows inline <style> only by nonce or by a published hash", () => {
    for (const name of ["style-src", "style-src-elem"]) {
      expect(policy.get(name)).toEqual([`'nonce-${NONCE}'`, `'${HASH}'`]);
    }
  });
});

describe("hosts", () => {
  it("has a policy only on the payments hosts and this computer", () => {
    expect(giveFrameEnvironment("payments.1stflock.com")).toBe("live");
    expect(giveFrameEnvironment("sandbox.payments.1stflock.com")).toBe("sandbox");
    expect(giveFrameEnvironment("localhost")).toBe("local");
    expect(giveFrameEnvironment("127.0.0.1")).toBe("local");
    for (const other of ["embed.1stflock.com", "1stflock.com", "payments.1stflock.com.evil.example", "evil-payments.1stflock.com", ""]) {
      expect(giveFrameEnvironment(other), other).toBeNull();
    }
  });
});

describe("inputs", () => {
  it("refuses a nonce that could break out of its quotes", () => {
    for (const bad of ["", "short", "AAAAAAAAAAAAAAAAAAAAAA=='; script-src *", "AAAAAAAAAAAAAAAAAAAAAA== x"]) {
      expect(() => giveFramePolicy("live", bad, [])).toThrow();
    }
  });

  it("makes 128-bit nonces that are never the same twice", () => {
    const seen = new Set(Array.from({ length: 200 }, () => newNonce()));
    expect(seen.size).toBe(200);
    for (const n of seen) expect(atob(n).length).toBe(16);
  });

  it("takes only well-formed hashes from a manifest, at most 16", () => {
    expect(manifestStyleHashes({ inline_style_hashes: [HASH, "'unsafe-inline'", "sha256-x' *", 7, null] })).toEqual([HASH]);
    expect(manifestStyleHashes({ inline_style_hashes: "sha256-abc" })).toEqual([]);
    expect(manifestStyleHashes({})).toEqual([]);
    expect(manifestStyleHashes({ inline_style_hashes: Array(40).fill(HASH) })).toHaveLength(16);
  });

  it("drops a malformed hash even when handed straight to the policy", () => {
    const policy = parse(giveFramePolicy("live", NONCE, ["'unsafe-inline'", HASH, "*"]));
    expect(policy.get("style-src-elem")).toEqual([`'nonce-${NONCE}'`, `'${HASH}'`]);
  });
});

describe("the inventory", () => {
  it("justifies every entry and says how its integrity is assured", () => {
    for (const e of GIVE_FRAME_INVENTORY) {
      expect(e.source).toMatch(/^https:\/\/[a-z0-9.-]+(\/[A-Za-z0-9._/-]*)?$/);
      expect(e.why.length, e.source).toBeGreaterThan(20);
      expect(e.integrity.length, e.source).toBeGreaterThan(10);
      expect(e.owner.length, e.source).toBeGreaterThan(3);
      expect(e.environments.length, e.source).toBeGreaterThan(0);
    }
  });

  it("puts every entry into at least one policy", () => {
    const policies = ENVS.map((env) => giveFramePolicy(env, NONCE, []));
    for (const e of GIVE_FRAME_INVENTORY) {
      expect(policies.some((p) => p.split(/\s|;/).includes(e.source)), e.source).toBe(true);
    }
  });
});
