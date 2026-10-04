/**
 * Spec 1 — Phases A + B of the runbook.
 *
 * What this spec asserts (pk/sk cohort surfaces, no hub UI session):
 *   - The seeded tenant has a boarded merchant account (validated via
 *     /v1/embed/config which 409s if the merchant isn't usable).
 *   - The seeded key pair is a TEST pair — pk_test_… + sk_test_… per
 *     guards.assertTestKey.
 *   - Origin allowlist works: localhost:* is allowed, evil.example is 403.
 *   - SDK Bearer auth resolves the right org/environment via /_test/sk-auth.
 *   - Webhook config supports synthetic event firing via
 *     POST /v1/embed/webhooks/test (which proves the events list +
 *     enabled endpoint configuration round-tripped).
 *
 * Documented gaps (require hub user session, NOT covered by this spec —
 * see donations/E2E-RUNBOOK.md for follow-up):
 *   - POST /v1/embed/keys (hub-cohort, requires user session + recent
 *     re-auth challenge). Orchestrator seeds the key directly via DB
 *     insert, exercising the same key_service code path; the API layer
 *     is covered by main-api/tests/integration/embed_hub.
 *   - PUT /v1/embed/keys/{id}/origins (hub-cohort, ditto).
 *   - PUT /v1/embed/webhooks (hub-cohort, ditto).
 *   - POST /v1/embed/verify-flow (hub-cohort, ditto). The verify-flow
 *     pipeline IS exercised end-to-end by every donor flow in spec 02 —
 *     a successful donation goes through every stage verify-flow simulates,
 *     so a green spec 02 transitively proves the verify pipeline works
 *     against real processor sandbox.
 */
import { test, expect } from "@playwright/test";

import { call, skHeaders } from "./_lib/api-client";
import { loadDescriptor } from "./_lib/descriptor";
import { assertTestKey } from "./_lib/guards";
import { WEBHOOK_EVENTS } from "./_lib/constants";

test.describe("Phase A + B — onboard, key, verify (cohort surfaces)", () => {
  test("merchant account is boarded after seed (proven via /v1/embed/config)", async () => {
    const sb = loadDescriptor();
    // /v1/embed/config 409s with "organization has no merchant account
    // configured" if the merchant isn't usable. A 200 here proves the
    // orchestrator seeded the merchant with charges_enabled=true,
    // payouts_enabled=true, processor_public_key set.
    const res = await call(sb.base_url, "/v1/embed/config", {
      headers: {
        "X-Flock-Pk": sb.publishable_key,
        Origin: `http://localhost:${process.env["PREVIEW_PORT"] ?? "5174"}`,
      },
    });
    expect(res.status, "config 200 means merchant is boarded").toBe(200);
    const body = res.body as {
      card_tokenization_public_key?: string;
      organization?: { id?: string };
      funds?: Array<{ id: string; name: string }>;
      payment_methods?: { card?: boolean; ach?: boolean };
    };
    expect(body.card_tokenization_public_key, "merchant has tokenization key").toBeTruthy();
    // The embed renders a payment method only when the config offers it; a
    // merchant seeded without card_enabled loads a form with no way to pay.
    expect(body.payment_methods?.card, "the embed offers card payment").toBe(true);
    expect(body.organization?.id).toBe(sb.organization_id);
    // The orchestrator seeded one fund (General Fund) — assert it's listed.
    expect(Array.isArray(body.funds)).toBe(true);
    expect((body.funds ?? []).length).toBeGreaterThanOrEqual(1);
    expect((body.funds ?? []).some((f) => f.id === sb.fund_id)).toBe(true);
  });

  test("seeded key pair is a TEST pair (safety guard)", async () => {
    const sb = loadDescriptor();
    assertTestKey({
      publishable_key: sb.publishable_key,
      secret_key: sb.secret_key,
    });
    expect(sb.publishable_key.startsWith("pk_test_"), "pk is test").toBe(true);
    expect(sb.secret_key.startsWith("sk_test_"), "sk is test").toBe(true);
    expect(sb.signing_secret.startsWith("whsec_"), "whsec_ prefix").toBe(true);
  });

  test("origin allowlist allows preview origin and blocks others (B4)", async () => {
    const sb = loadDescriptor();
    const previewOrigin = `http://localhost:${process.env["PREVIEW_PORT"] ?? "5174"}`;
    const allowed = await call(sb.base_url, "/v1/embed/config", {
      headers: { "X-Flock-Pk": sb.publishable_key, Origin: previewOrigin },
    });
    expect(allowed.status).toBe(200);

    const blocked = await call(sb.base_url, "/v1/embed/config", {
      headers: {
        "X-Flock-Pk": sb.publishable_key,
        Origin: "http://evil.example.com:9999",
      },
      throwOnError: false,
    });
    expect(blocked.status, "non-allowlisted origin should be 403").toBe(403);
  });

  test("SDK Bearer (sk) resolves the right org/environment (/_test/sk-auth)", async () => {
    const sb = loadDescriptor();
    const res = await call(sb.base_url, "/v1/embed/_test/sk-auth", {
      headers: skHeaders(sb.secret_key),
    });
    expect(res.status).toBe(200);
    const body = res.body as { organization_id?: string; environment?: string };
    expect(body.environment).toBe("test");
    expect(body.organization_id).toBe(sb.organization_id);
  });

  test("invalid sk is rejected with 401", async () => {
    const sb = loadDescriptor();
    const res = await call(sb.base_url, "/v1/embed/_test/sk-auth", {
      headers: skHeaders("sk_test_invalidkey0000000000000000000000"),
      throwOnError: false,
    });
    // Either 401 (no match) or 403 (not allowed). Anything < 400 is wrong.
    expect(res.status, `bad sk gave ${res.status}; expected 4xx`).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  test("webhook test fires a synthetic donation.completed event (B5)", async () => {
    const sb = loadDescriptor();
    const eventType = "donation.completed";
    expect(WEBHOOK_EVENTS).toContain(eventType);
    const res = await call(sb.base_url, "/v1/embed/webhooks/test", {
      method: "POST",
      headers: skHeaders(sb.secret_key),
      body: { event_type: eventType },
    });
    expect(res.status).toBe(200);
    const body = res.body as { event_id?: string; queued?: boolean };
    expect(body.queued).toBe(true);
    expect(body.event_id?.startsWith("evt_test_")).toBe(true);
  });
});
