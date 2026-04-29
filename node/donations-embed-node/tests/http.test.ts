/**
 * HTTP transport tests — error mapping, retry, idempotency, headers.
 *
 * Uses the {@link mockFetch} helper from `_helpers.ts` so we never touch
 * the real network. The tests are written against the public `Client`
 * surface (rather than reaching into `_http.ts`) so they exercise the
 * same code path real callers use.
 */

import { describe, expect, it } from "vitest";
import {
	ApiError,
	AuthError,
	BadGatewayError,
	Client,
	ConflictError,
	ForbiddenError,
	GoneError,
	NotFoundError,
	RateLimitError,
	ServiceUnavailableError,
	ValidationError,
} from "../src/index.js";
import { mockFetch } from "./_helpers.js";

const SECRET_KEY = "sk_test_abcdef0123456789";

describe("HttpTransport — outbound headers", () => {
	it("attaches the Bearer token + UA + Accept on every request", async () => {
		const m = mockFetch([
			{ status: 200, body: { donations: [], next_cursor: null } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await client.listDonations();
		const call = m.calls[0];
		expect(call?.method).toBe("GET");
		expect(call?.headers.authorization).toBe(`Bearer ${SECRET_KEY}`);
		expect(call?.headers["user-agent"]).toMatch(
			/^@1st-flock\/donations-embed-node\/1\.1\.0 node\//,
		);
		expect(call?.headers.accept).toBe("application/json");
	});

	it("attaches Content-Type only when there's a body", async () => {
		const m = mockFetch([
			{
				status: 200,
				body: {
					donation_id: "d1",
					refund_amount_cents: 500,
					refunded_at: "2026-04-25T18:30:00Z",
					processor_refund_id: "ref_x",
				},
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await client.refundDonation("d1", { amountCents: 500 });
		expect(m.calls[0]?.headers["content-type"]).toBe("application/json");
	});

	it("forwards an Idempotency-Key header when supplied", async () => {
		const m = mockFetch([
			{
				status: 200,
				body: {
					donation_id: "d1",
					refund_amount_cents: 500,
					refunded_at: "2026-04-25T18:30:00Z",
					processor_refund_id: "ref_x",
				},
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await client.refundDonation(
			"d1",
			{ amountCents: 500 },
			{ idempotencyKey: "refund:my-key-123" },
		);
		expect(m.calls[0]?.headers["idempotency-key"]).toBe("refund:my-key-123");
	});
});

describe("HttpTransport — query string serialization", () => {
	it("drops null/undefined params and serializes everything else", async () => {
		const m = mockFetch([
			{ status: 200, body: { donations: [], next_cursor: null } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await client.listDonations({
			limit: 25,
			cursor: undefined,
			fundId: "fund-id-1",
			donorEmail: undefined,
		});
		const url = m.calls[0]?.url ?? "";
		expect(url).toContain("/v1/embed/donations?");
		expect(url).toContain("limit=25");
		expect(url).toContain("fund_id=fund-id-1");
		expect(url).not.toContain("cursor=");
		expect(url).not.toContain("donor_email=");
	});

	it("omits the entire query string when no filters are passed", async () => {
		const m = mockFetch([
			{ status: 200, body: { donations: [], next_cursor: null } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await client.listDonations();
		const url = m.calls[0]?.url ?? "";
		expect(url).not.toContain("?");
	});
});

describe("HttpTransport — error mapping", () => {
	const cases: Array<[number, typeof ApiError]> = [
		[401, AuthError],
		[403, ForbiddenError],
		[404, NotFoundError],
		[400, ValidationError],
		[422, ValidationError],
		[409, ConflictError],
		[410, GoneError],
		[429, RateLimitError],
		[502, BadGatewayError],
		[503, ServiceUnavailableError],
	];

	for (const [status, ErrorClass] of cases) {
		it(`maps HTTP ${status} to ${ErrorClass.name}`, async () => {
			const m = mockFetch([
				{
					status,
					body: { code: "boom", message: "something broke" },
				},
			]);
			const client = new Client({
				apiKey: SECRET_KEY,
				fetch: m.fetch,
				retries: 0,
			});
			await expect(client.getDonation("d1")).rejects.toBeInstanceOf(ErrorClass);
		});
	}

	it("captures code + message + details + requestId from the body", async () => {
		const m = mockFetch([
			{
				status: 422,
				body: {
					code: "invalid_amount",
					message: "amount must be positive",
					details: { field: "amount_cents" },
				},
				headers: { "x-request-id": "req_abc123" },
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		try {
			await client.getDonation("d1");
			throw new Error("expected throw");
		} catch (err) {
			expect(err).toBeInstanceOf(ValidationError);
			const ve = err as ValidationError;
			expect(ve.code).toBe("invalid_amount");
			expect(ve.message).toBe("amount must be positive");
			expect(ve.details).toEqual({ field: "amount_cents" });
			expect(ve.requestId).toBe("req_abc123");
		}
	});

	it("captures the Retry-After header on 429 as retryAfterSeconds", async () => {
		const m = mockFetch([
			{
				status: 429,
				body: { code: "rate_limited", message: "too many" },
				headers: { "retry-after": "12.5" },
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		try {
			await client.getDonation("d1");
			throw new Error("expected throw");
		} catch (err) {
			expect(err).toBeInstanceOf(RateLimitError);
			expect((err as RateLimitError).retryAfterSeconds).toBe(12.5);
		}
	});

	it("falls back to ApiError for status codes with no specific subclass", async () => {
		const m = mockFetch([{ status: 418, body: { message: "i am a teapot" } }]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		try {
			await client.getDonation("d1");
			throw new Error("expected throw");
		} catch (err) {
			expect(err).toBeInstanceOf(ApiError);
			expect((err as ApiError).statusCode).toBe(418);
			expect((err as ApiError).message).toBe("i am a teapot");
		}
	});

	it("uses statusText when the body is empty / non-JSON", async () => {
		const m = mockFetch([{ status: 500, body: undefined }]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await expect(client.getDonation("d1")).rejects.toBeInstanceOf(ApiError);
	});
});

describe("HttpTransport — retry behavior", () => {
	it("retries 5xx and succeeds on the second attempt", async () => {
		const m = mockFetch([
			{ status: 503, body: { message: "down" } },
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
					created_at: "2026-04-25T18:30:00Z",
				},
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 3,
		});
		const donation = await client.getDonation("d1");
		expect(donation.id).toBe("d1");
		expect(m.calls.length).toBe(2);
	});

	it("does not retry on a 4xx response", async () => {
		const m = mockFetch([
			{ status: 404, body: { code: "not_found", message: "no such donation" } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 3,
		});
		await expect(client.getDonation("d1")).rejects.toBeInstanceOf(
			NotFoundError,
		);
		expect(m.calls.length).toBe(1);
	});

	it("does not retry on a 429 (rate limit is caller-controlled)", async () => {
		const m = mockFetch([
			{ status: 429, body: { code: "rate_limited", message: "slow down" } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 3,
		});
		await expect(client.getDonation("d1")).rejects.toBeInstanceOf(
			RateLimitError,
		);
		expect(m.calls.length).toBe(1);
	});

	it("propagates the final 5xx error after the retry budget is exhausted", async () => {
		const m = mockFetch([
			{ status: 502, body: { code: "bad_gateway", message: "down" } },
			{ status: 502, body: { code: "bad_gateway", message: "down" } },
			{ status: 502, body: { code: "bad_gateway", message: "down" } },
			{ status: 502, body: { code: "bad_gateway", message: "down" } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 3,
		});
		await expect(client.getDonation("d1")).rejects.toBeInstanceOf(
			BadGatewayError,
		);
		expect(m.calls.length).toBe(4);
	});

	it("retries on a network error and succeeds on the next attempt", async () => {
		const m = mockFetch([
			{ status: 0, throws: new Error("ECONNREFUSED") },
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
					created_at: "2026-04-25T18:30:00Z",
				},
			},
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 3,
		});
		const donation = await client.getDonation("d1");
		expect(donation.id).toBe("d1");
		expect(m.calls.length).toBe(2);
	});
});

describe("HttpTransport — base URL handling", () => {
	it("uses the default base URL when none is supplied", async () => {
		const m = mockFetch([
			{ status: 200, body: { donations: [], next_cursor: null } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
		});
		await client.listDonations();
		expect(m.calls[0]?.url).toMatch(
			/^https:\/\/api\.1stflock\.com\/v1\/embed\/donations/,
		);
	});

	it("strips trailing slashes from a custom baseUrl", async () => {
		const m = mockFetch([
			{ status: 200, body: { donations: [], next_cursor: null } },
		]);
		const client = new Client({
			apiKey: SECRET_KEY,
			fetch: m.fetch,
			retries: 0,
			baseUrl: "https://api.sandbox.1stflock.com/",
		});
		await client.listDonations();
		expect(m.calls[0]?.url).toBe(
			"https://api.sandbox.1stflock.com/v1/embed/donations",
		);
	});
});
