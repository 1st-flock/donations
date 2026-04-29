/**
 * Per-endpoint client tests. Each method is exercised against a mocked
 * `fetch` so the URL, method, body, headers, and response parsing are
 * all asserted end-to-end.
 */

import { describe, expect, it } from "vitest";
import { Client, idempotencyKey } from "../src/index.js";
import { mockFetch } from "./_helpers.js";

const SECRET_KEY = "sk_test_abcdef0123456789";
const LIVE_KEY = "sk_live_abcdef0123456789";

describe("Client — constructor validation", () => {
	it("rejects missing apiKey", () => {
		expect(() => new Client({ apiKey: "" })).toThrow(TypeError);
	});

	it("rejects publishable keys (pk_*)", () => {
		expect(
			() =>
				new Client({
					apiKey: "pk_live_xxx",
				}),
		).toThrow(TypeError);
	});

	it("rejects publishable test keys (pk_test_*) too", () => {
		expect(() => new Client({ apiKey: "pk_test_xxx" })).toThrow(TypeError);
	});

	it("rejects unknown sk_* prefixes", () => {
		expect(() => new Client({ apiKey: "sk_unknown_xxx" })).toThrow(TypeError);
	});

	it("rejects uppercased prefixes (case-sensitive)", () => {
		expect(() => new Client({ apiKey: "SK_LIVE_xxx" })).toThrow(TypeError);
	});

	it("accepts a sk_test_ key", () => {
		expect(() => new Client({ apiKey: SECRET_KEY })).not.toThrow();
	});

	it("accepts a sk_live_ key", () => {
		expect(() => new Client({ apiKey: LIVE_KEY })).not.toThrow();
	});
});

describe("Client — environment resolution", () => {
	it("resolves to 'live' for a sk_live_ key", () => {
		const client = new Client({ apiKey: LIVE_KEY });
		expect(client.environment).toBe("live");
	});

	it("resolves to 'test' for a sk_test_ key", () => {
		const client = new Client({ apiKey: SECRET_KEY });
		expect(client.environment).toBe("test");
	});

	it("two clients with the same key resolve to the same environment", () => {
		const a = new Client({ apiKey: LIVE_KEY });
		const b = new Client({ apiKey: LIVE_KEY });
		expect(a.environment).toBe(b.environment);
	});
});

describe("Client — listDonations", () => {
	it("hits GET /v1/embed/donations with the supplied filters", async () => {
		const m = mockFetch([
			{
				status: 200,
				body: {
					donations: [
						{
							id: "d1",
							confirmation_id: "don_d1",
							donor_name: "Sam",
							donor_email: "sam@example.com",
							gross_amount_cents: 5175,
							fee_amount_cents: 175,
							net_amount_cents: 5000,
							payment_method_type: "card",
							payment_method_last4: "4242",
							funds: [],
							refunded_amount_cents: 0,
							status: "completed",
							test_mode: true,
							created_at: "2026-04-25T18:30:00Z",
						},
					],
					next_cursor: "abc123",
				},
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		const result = await client.listDonations({ limit: 10, fundId: "fund-x" });
		expect(result.donations.length).toBe(1);
		expect(result.next_cursor).toBe("abc123");
		expect(m.calls[0]?.url).toMatch(/limit=10/);
		expect(m.calls[0]?.url).toMatch(/fund_id=fund-x/);
	});
});

describe("Client — getDonation", () => {
	it("hits GET /v1/embed/donations/{id} with URL-encoded path", async () => {
		const m = mockFetch([
			{
				status: 200,
				body: {
					id: "d1",
					confirmation_id: "don_d1",
					donor_name: "Sam",
					donor_email: "sam@example.com",
					gross_amount_cents: 5000,
					fee_amount_cents: 0,
					net_amount_cents: 5000,
					payment_method_type: "card",
					payment_method_last4: "4242",
					funds: [],
					refunded_amount_cents: 0,
					status: "completed",
					test_mode: false,
					created_at: "2026-04-25T18:30:00Z",
				},
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		const donation = await client.getDonation("d1");
		expect(donation.id).toBe("d1");
		expect(donation.test_mode).toBe(false);
		expect(m.calls[0]?.url).toContain("/v1/embed/donations/d1");
	});

	it("URL-encodes weird path segments", async () => {
		const m = mockFetch([
			{
				status: 200,
				body: {
					id: "d/1",
					confirmation_id: "don_d1",
					donor_name: "Sam",
					donor_email: "sam@example.com",
					gross_amount_cents: 5000,
					fee_amount_cents: 0,
					net_amount_cents: 5000,
					payment_method_type: "card",
					payment_method_last4: "4242",
					funds: [],
					refunded_amount_cents: 0,
					status: "completed",
					test_mode: false,
					created_at: "2026-04-25T18:30:00Z",
				},
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await client.getDonation("d/1");
		expect(m.calls[0]?.url).toContain("/v1/embed/donations/d%2F1");
	});
});

describe("Client — refundDonation", () => {
	it("hits POST /v1/embed/donations/{id}/refund with the body + idempotency key", async () => {
		const m = mockFetch([
			{
				status: 200,
				body: {
					donation_id: "d1",
					refund_amount_cents: 1000,
					refunded_at: "2026-04-25T18:35:00Z",
					processor_refund_id: "ref_x",
				},
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		const refund = await client.refundDonation(
			"d1",
			{ amountCents: 1000, reason: "donor request" },
			{ idempotencyKey: idempotencyKey("refund") },
		);
		expect(refund.refund_amount_cents).toBe(1000);
		const call = m.calls[0];
		expect(call?.method).toBe("POST");
		expect(call?.url).toContain("/v1/embed/donations/d1/refund");
		expect(call?.headers["idempotency-key"]).toMatch(/^refund:[0-9a-f-]+$/);
		const body = JSON.parse(call?.body ?? "{}");
		expect(body.amount_cents).toBe(1000);
		expect(body.reason).toBe("donor request");
	});

	it("issues a full refund when amountCents is omitted", async () => {
		const m = mockFetch([
			{
				status: 200,
				body: {
					donation_id: "d1",
					refund_amount_cents: 5175,
					refunded_at: "2026-04-25T18:35:00Z",
					processor_refund_id: "ref_y",
				},
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await client.refundDonation("d1");
		const body = JSON.parse(m.calls[0]?.body ?? "{}");
		expect(body.amount_cents).toBeUndefined();
		expect(body.reason).toBeUndefined();
	});
});

describe("Client — listRecurring", () => {
	it("hits GET /v1/embed/recurring with status filter", async () => {
		const m = mockFetch([
			{ status: 200, body: { recurring: [], next_cursor: null } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await client.listRecurring({ status: "active", limit: 50 });
		expect(m.calls[0]?.url).toMatch(/status=active/);
		expect(m.calls[0]?.url).toMatch(/limit=50/);
	});
});

describe("Client — cancelRecurring", () => {
	it("hits POST /v1/embed/recurring/{id}/cancel", async () => {
		const m = mockFetch([
			{
				status: 200,
				body: {
					id: "r1",
					status: "cancelled",
					already_cancelled: false,
				},
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		const result = await client.cancelRecurring("r1");
		expect(result.id).toBe("r1");
		expect(result.status).toBe("cancelled");
		expect(result.already_cancelled).toBe(false);
		expect(m.calls[0]?.method).toBe("POST");
		expect(m.calls[0]?.url).toContain("/v1/embed/recurring/r1/cancel");
	});

	it("returns already_cancelled=true on idempotent replay", async () => {
		const m = mockFetch([
			{
				status: 200,
				body: { id: "r1", status: "cancelled", already_cancelled: true },
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		const result = await client.cancelRecurring("r1", {
			idempotencyKey: "cancel:r1",
		});
		expect(result.already_cancelled).toBe(true);
		expect(m.calls[0]?.headers["idempotency-key"]).toBe("cancel:r1");
	});
});

describe("Client — testWebhook", () => {
	it("hits POST /v1/embed/webhooks/test with the default event_type", async () => {
		const m = mockFetch([
			{ status: 200, body: { event_id: "evt_x", queued: true } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		const result = await client.testWebhook();
		expect(result.event_id).toBe("evt_x");
		expect(result.queued).toBe(true);
		const body = JSON.parse(m.calls[0]?.body ?? "{}");
		expect(body.event_type).toBe("donation.created");
	});

	it("forwards a custom event_type", async () => {
		const m = mockFetch([
			{ status: 200, body: { event_id: "evt_y", queued: true } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await client.testWebhook("recurring.payment_failed");
		const body = JSON.parse(m.calls[0]?.body ?? "{}");
		expect(body.event_type).toBe("recurring.payment_failed");
	});
});

describe("idempotencyKey — helper", () => {
	it("returns a tagged UUID4 with the supplied use case", () => {
		const k = idempotencyKey("refund");
		expect(k).toMatch(
			/^refund:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
	});

	it("returns a bare UUID4 when no use case is supplied", () => {
		const k = idempotencyKey();
		expect(k).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
	});

	it("rejects invalid use cases", () => {
		expect(() => idempotencyKey("Refund")).toThrow(TypeError);
		expect(() => idempotencyKey("")).toThrow(TypeError);
		expect(() => idempotencyKey("with spaces")).toThrow(TypeError);
	});
});
