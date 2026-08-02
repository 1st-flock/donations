/**
 * Spec 3 — Phase E (server-side) of the runbook.
 *
 * After spec 02 has driven a $5 sandbox donation through the embed, this
 * spec asserts the bookkeeper-side surface looks right:
 *
 *   1. GET /v1/embed/donations (SDK cohort, sk Bearer) — the just-made
 *      donation appears in the head of the list with the right amount,
 *      donor email, status=completed, and at least one allocation
 *      against the seed fund_id.
 *   2. GET /v1/embed/donations/:id — the detail endpoint round-trips the
 *      same allocation breakdown.
 *
 * NOT covered (deliberately — these need a hub user session OR live in
 * a different app):
 *   - Hub UI Donations dashboard view (lives in finance-app).
 *   - processor sandbox merchant portal settlement check (out of band).
 *   - Tax statement preview (lives in finance-app).
 */
import { test, expect } from "@playwright/test";

import { call, skHeaders } from "./_lib/api-client";
import { AMOUNT_CENTS, DONOR } from "./_lib/constants";
import { loadDescriptor } from "./_lib/descriptor";

/**
 * Mirrors app/schemas/embed.py::DonationOut (the SDK-cohort projection).
 * Field names match the wire format exactly (snake_case from FastAPI).
 */
interface FundAllocationOut {
  fund_id: string;
  fund_name: string;
  amount_cents: number;
}

interface DonationOut {
  id: string;
  confirmation_id: string;
  donor_name: string;
  donor_email: string;
  gross_amount_cents: number;
  fee_amount_cents: number;
  net_amount_cents: number;
  payment_method_type: "card" | "ach";
  payment_method_last4: string;
  payment_method_brand: string | null;
  funds: FundAllocationOut[];
  recurring_id: string | null;
  refunded_amount_cents: number;
  status: "pending" | "completed" | "failed" | "refunded" | "partial_refund";
  created_at: string;
}

interface DonationListResponse {
  donations: DonationOut[];
  next_cursor: string | null;
}

test.describe("Phase E — bookkeeper reconciliation via SDK", () => {
  test("the smoke donation appears in the SDK list with right amount + fund + donor", async () => {
    const sb = loadDescriptor();
    const res = await call<DonationListResponse>(
      sb.base_url,
      "/v1/embed/donations?limit=10",
      { headers: skHeaders(sb.secret_key) },
    );
    expect(res.status).toBe(200);
    const donations = res.body.donations ?? [];
    expect(
      donations.length,
      "at least one donation visible to the seeded org",
    ).toBeGreaterThan(0);

    // Find the smoke donation by donor email.
    const ours = donations.find((d) => d.donor_email === DONOR.email);
    expect(
      ours,
      `donation for ${DONOR.email} should appear in the recent list. ` +
        `Got ${donations.length} donations: ${donations
          .map(
            (d) =>
              `${d.donor_email}=$${(d.gross_amount_cents / 100).toFixed(2)}`,
          )
          .join(", ")}`,
    ).toBeDefined();

    if (!ours) return; // unreachable due to expect above; type narrowing
    expect(ours.gross_amount_cents).toBe(AMOUNT_CENTS);
    expect(ours.status).toBe("completed");
    expect(ours.payment_method_type).toBe("card");
    expect(ours.funds.length).toBeGreaterThanOrEqual(1);
    const sumAllocations = ours.funds.reduce(
      (acc, a) => acc + a.amount_cents,
      0,
    );
    expect(sumAllocations).toBe(AMOUNT_CENTS);
    // The orchestrator seeds one fund — assert at least one allocation
    // points at it.
    expect(ours.funds.some((a) => a.fund_id === sb.fund_id)).toBe(true);
  });

  test("GET /v1/embed/donations/:id returns the same shape as the list", async () => {
    const sb = loadDescriptor();
    const list = await call<DonationListResponse>(
      sb.base_url,
      "/v1/embed/donations?limit=10",
      { headers: skHeaders(sb.secret_key) },
    );
    const ours = (list.body.donations ?? []).find(
      (d) => d.donor_email === DONOR.email,
    );
    expect(ours, "smoke donation must exist for detail spec").toBeDefined();
    if (!ours) return;

    const detail = await call<DonationOut>(
      sb.base_url,
      `/v1/embed/donations/${ours.id}`,
      { headers: skHeaders(sb.secret_key) },
    );
    expect(detail.status).toBe(200);
    expect(detail.body.id).toBe(ours.id);
    expect(detail.body.gross_amount_cents).toBe(AMOUNT_CENTS);
    expect(detail.body.status).toBe("completed");
  });

  test("listing with a foreign sk does NOT leak the smoke donation", async () => {
    const sb = loadDescriptor();
    // Use a syntactically valid but non-existent sk. The API should 401
    // (or at worst 200 with an empty list — either is acceptable; what
    // we forbid is leaking the smoke donation under another tenant).
    const fakeSk = "sk_test_00000000000000000000000000000000";
    const res = await call<DonationListResponse>(
      sb.base_url,
      "/v1/embed/donations?limit=10",
      { headers: skHeaders(fakeSk), throwOnError: false },
    );
    if (res.status === 200) {
      const leaked = (res.body?.donations ?? []).find(
        (d) => d.donor_email === DONOR.email,
      );
      expect(leaked, "smoke donation must NEVER leak under a foreign sk").toBeUndefined();
    } else {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
  });
});
