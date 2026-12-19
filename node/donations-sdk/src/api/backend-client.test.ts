import type { MockInstance } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { processorBrandWords } from "../../tests/processor-brands";
import { ApiError, BackendClient } from "./backend-client.js";

type FetchSpy = MockInstance<typeof globalThis.fetch>;

/** Build a Response-like object the BackendClient will treat as a fetch result. */
function makeResponse(
	status: number,
	body?: unknown,
	headers?: Record<string, string>,
): Response {
	return new Response(body !== undefined ? JSON.stringify(body) : null, {
		status,
		headers: { "Content-Type": "application/json", ...headers },
	});
}

function makeTextResponse(status: number, text: string): Response {
	return new Response(text, {
		status,
		headers: { "Content-Type": "text/plain" },
	});
}

describe("BackendClient — request shape", () => {
	let fetchSpy: FetchSpy;

	beforeEach(() => {
		fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(makeResponse(200, { status: "ok" }));
	});

	afterEach(() => {
		fetchSpy.mockRestore();
	});

	it("uses the default base URL when none is provided", async () => {
		const client = new BackendClient({ publishableKey: "pk_test_abc" });
		await client.getConfig();
		const [url] = fetchSpy.mock.calls[0] ?? [];
		expect(String(url)).toBe("https://api.1stflock.com/v1/embed/config");
	});

	it("uses the explicit baseUrl override", async () => {
		const client = new BackendClient({
			publishableKey: "pk_test_abc",
			baseUrl: "https://api.sandbox.1stflock.com",
		});
		await client.listFunds();
		const [url] = fetchSpy.mock.calls[0] ?? [];
		expect(String(url)).toBe("https://api.sandbox.1stflock.com/v1/embed/funds");
	});

	it("strips a trailing slash from the baseUrl", async () => {
		const client = new BackendClient({
			publishableKey: "pk_test_abc",
			baseUrl: "https://api.example.com/",
		});
		await client.getConfig();
		const [url] = fetchSpy.mock.calls[0] ?? [];
		expect(String(url)).toBe("https://api.example.com/v1/embed/config");
	});

	it("sends X-Flock-Pk: <pk> for browser-cohort auth", async () => {
		// Browser-cohort uses a custom header — Authorization: Bearer is
		// reserved for the SDK-server cohort with sk_… secret keys. The
		// API's `require_pk` rejects pk_… via Bearer with a 401.
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		await client.getConfig();
		const init = fetchSpy.mock.calls[0]?.[1];
		const headers = new Headers(init?.headers ?? {});
		expect(headers.get("X-Flock-Pk")).toBe("pk_test_xyz");
		// Defense in depth: must NOT also leak pk via Bearer (would cross
		// cohorts on a misconfigured proxy).
		expect(headers.get("Authorization")).toBeNull();
	});

	it("sends Content-Type: application/json", async () => {
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		await client.getConfig();
		const init = fetchSpy.mock.calls[0]?.[1];
		const headers = new Headers(init?.headers ?? {});
		expect(headers.get("Content-Type")).toBe("application/json");
	});

	it("sends an embed-version header for telemetry", async () => {
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		await client.getConfig();
		const init = fetchSpy.mock.calls[0]?.[1];
		const headers = new Headers(init?.headers ?? {});
		expect(headers.get("X-1stFlock-Embed-Version")).toMatch(
			/^[0-9]+\.[0-9]+\.[0-9]+/,
		);
	});

	it("does NOT send a body on GET requests", async () => {
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		await client.getConfig();
		const init = fetchSpy.mock.calls[0]?.[1];
		expect(init?.body).toBeUndefined();
	});

	it("sends a JSON-stringified body on POST requests", async () => {
		fetchSpy.mockResolvedValueOnce(
			makeResponse(200, {
				session_id: "abc",
				expires_at: "2026-01-01T00:00:00Z",
				card_tokenization_public_key: "pk_tok_xxx",
			}),
		);
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		await client.createSession({ draft_amount_cents: 5000, ach: false });
		const init = fetchSpy.mock.calls[0]?.[1];
		expect(init?.method).toBe("POST");
		const parsed = JSON.parse(String(init?.body));
		expect(parsed).toEqual({ draft_amount_cents: 5000, ach: false });
	});

	it("targets the right path for confirmSession with the session id", async () => {
		fetchSpy.mockResolvedValueOnce(
			makeResponse(200, {
				confirmation_id: "don_x",
				donation_id: "uuid-x",
				base_amount_cents: 5000,
				fee_cents: 175,
				amount_charged_cents: 5175,
				payment_method: { type: "card", last4: "4242", brand: "visa" },
			}),
		);
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		await client.confirmSession("session-uuid-1", {
			donor: { name: "Sam", email: "sam@example.com" },
			allocations: [{ fund_id: "fund-1", amount_cents: 5000 }],
			frequency: "one_time",
			cover_fees: true,
			payment: { type: "card", card_token: "tok_xxx" },
		});
		const [url] = fetchSpy.mock.calls[0] ?? [];
		expect(String(url)).toBe(
			"https://api.1stflock.com/v1/embed/sessions/session-uuid-1/confirm",
		);
	});
});

describe("BackendClient — success responses", () => {
	let fetchSpy: FetchSpy;

	beforeEach(() => {
		fetchSpy = vi.spyOn(globalThis, "fetch");
	});

	afterEach(() => {
		fetchSpy.mockRestore();
	});

	it("returns the JSON body for getConfig", async () => {
		const body = {
			organization: { id: "org-1", name: "Test Org" },
			theme: {},
			suggested_amounts_cents: [1000, 2500, 10000],
			frequencies: ["one_time", "monthly"],
			funds: [],
			rates: {
				card_pct: 0.029,
				card_fixed_cents: 30,
				ach_pct: 0,
				ach_fixed_cents: 0,
			},
			card_tokenization_public_key: "pk_tok_abc",
			tax: { deductible: true },
		};
		fetchSpy.mockResolvedValueOnce(makeResponse(200, body));
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		const result = await client.getConfig();
		expect(result).toEqual(body);
	});

	it("returns the JSON body for listFunds", async () => {
		const body = [{ id: "f1", name: "General", is_default: true }];
		fetchSpy.mockResolvedValueOnce(makeResponse(200, body));
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		const result = await client.listFunds();
		expect(result).toEqual(body);
	});

	it("returns the JSON body for createSession", async () => {
		const body = {
			session_id: "sess-1",
			expires_at: "2026-05-01T00:00:00Z",
			card_tokenization_public_key: "pk_tok_xxx",
			bank_link_token: null,
		};
		fetchSpy.mockResolvedValueOnce(makeResponse(200, body));
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		const result = await client.createSession({ ach: false });
		expect(result).toEqual(body);
	});

	it("returns the JSON body for confirmSession", async () => {
		const body = {
			confirmation_id: "don_xyz",
			donation_id: "uuid-2",
			base_amount_cents: 5000,
			fee_cents: 175,
			amount_charged_cents: 5175,
			payment_method: { type: "card", last4: "4242", brand: "visa" },
			recurring_id: null,
		};
		fetchSpy.mockResolvedValueOnce(makeResponse(200, body));
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		const result = await client.confirmSession("sess-1", {
			donor: { name: "Sam", email: "sam@example.com" },
			allocations: [{ fund_id: "f1", amount_cents: 5000 }],
			frequency: "one_time",
			cover_fees: true,
			payment: { type: "card", card_token: "tok_xxx" },
		});
		expect(result).toEqual(body);
	});
});

describe("BackendClient — error mapping (per spec §6.3)", () => {
	let fetchSpy: FetchSpy;

	beforeEach(() => {
		fetchSpy = vi.spyOn(globalThis, "fetch");
	});

	afterEach(() => {
		fetchSpy.mockRestore();
	});

	it("402 → 'Your card was declined' message; retryable=true", async () => {
		fetchSpy.mockResolvedValueOnce(
			makeResponse(402, {
				error_code: "card_declined",
				user_message: "Your card was declined. Please try another.",
				retryable: true,
			}),
		);
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		try {
			await client.confirmSession("sess-1", {
				donor: { name: "S", email: "s@x.com" },
				allocations: [{ fund_id: "f1", amount_cents: 1 }],
				frequency: "one_time",
				cover_fees: false,
				payment: { type: "card", card_token: "tok_x" },
			});
			expect.fail("expected ApiError");
		} catch (err) {
			expect(err).toBeInstanceOf(ApiError);
			const e = err as ApiError;
			expect(e.status).toBe(402);
			expect(e.code).toBe("card_declined");
			expect(e.userMessage).toContain("declined");
			expect(e.retryable).toBe(true);
		}
	});

	it("402 with no body → falls back to the spec default decline message", async () => {
		fetchSpy.mockResolvedValueOnce(makeResponse(402));
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		const promise = client.getConfig();
		await expect(promise).rejects.toBeInstanceOf(ApiError);
		try {
			await promise;
		} catch (err) {
			const e = err as ApiError;
			expect(e.userMessage).toBe(
				"Your card was declined. Try a different card or use bank transfer.",
			);
		}
	});

	it("410 → 'session expired' user message", async () => {
		fetchSpy.mockResolvedValueOnce(
			makeResponse(410, {
				code: "session_expired",
				message: "session expired",
			}),
		);
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		const promise = client.getConfig();
		try {
			await promise;
		} catch (err) {
			const e = err as ApiError;
			expect(e.status).toBe(410);
			expect(e.userMessage).toBe(
				"This donation flow has expired. Please refresh and try again.",
			);
			expect(e.retryable).toBe(false);
		}
	});

	it("429 → 'too many requests' user message; retryable=true", async () => {
		fetchSpy.mockResolvedValueOnce(
			makeResponse(429, { code: "rate_limited", message: "rate limit" }),
		);
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		try {
			await client.getConfig();
		} catch (err) {
			const e = err as ApiError;
			expect(e.status).toBe(429);
			expect(e.userMessage).toBe(
				"Too many requests. Please try again in a minute.",
			);
			expect(e.retryable).toBe(true);
		}
	});

	it("503 → 'temporarily unavailable' user message; retryable=true", async () => {
		fetchSpy.mockResolvedValueOnce(
			makeResponse(503, {
				code: "not_configured",
				message: "platform pricing not configured",
			}),
		);
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		try {
			await client.getConfig();
		} catch (err) {
			const e = err as ApiError;
			expect(e.userMessage).toBe(
				"Donations are temporarily unavailable. Please try again shortly.",
			);
			expect(e.retryable).toBe(true);
		}
	});

	it("4xx other (e.g. 401) → server-provided message", async () => {
		fetchSpy.mockResolvedValueOnce(
			makeResponse(401, {
				code: "unauthorized",
				message: "missing X-Flock-Pk header",
			}),
		);
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		try {
			await client.getConfig();
		} catch (err) {
			const e = err as ApiError;
			expect(e.status).toBe(401);
			expect(e.code).toBe("unauthorized");
			expect(e.userMessage).toBe("missing X-Flock-Pk header");
			expect(e.retryable).toBe(false);
		}
	});

	it("5xx other → 'something went wrong'", async () => {
		fetchSpy.mockResolvedValueOnce(makeResponse(500));
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		try {
			await client.getConfig();
		} catch (err) {
			const e = err as ApiError;
			expect(e.status).toBe(500);
			expect(e.userMessage).toBe("Something went wrong. Please try again.");
			expect(e.retryable).toBe(true);
		}
	});

	it("non-JSON error body falls back to status-based default", async () => {
		fetchSpy.mockResolvedValueOnce(makeTextResponse(500, "internal error"));
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		try {
			await client.getConfig();
		} catch (err) {
			const e = err as ApiError;
			expect(e.userMessage).toBe("Something went wrong. Please try again.");
		}
	});

	it("network error → ApiError with status=0 and a generic user message", async () => {
		fetchSpy.mockRejectedValueOnce(new TypeError("fetch failed"));
		const client = new BackendClient({ publishableKey: "pk_test_xyz" });
		try {
			await client.getConfig();
			expect.fail("expected ApiError");
		} catch (err) {
			const e = err as ApiError;
			expect(e).toBeInstanceOf(ApiError);
			expect(e.status).toBe(0);
			expect(e.code).toBe("network_error");
			expect(e.retryable).toBe(true);
		}
	});

	it("user-visible messages NEVER mention vendor names", async () => {
		const statuses = [402, 410, 429, 500, 503];
		for (const s of statuses) {
			fetchSpy.mockResolvedValueOnce(makeResponse(s));
			const client = new BackendClient({ publishableKey: "pk_test_xyz" });
			try {
				await client.getConfig();
			} catch (err) {
				const e = err as ApiError;
				expect(processorBrandWords(e.userMessage)).toEqual([]);
				expect(e.userMessage).not.toMatch(/\bPlaid\b/i);
				expect(e.userMessage).not.toMatch(/\bCloudflare\b/i);
				expect(e.userMessage).not.toMatch(/\bAWS\b/);
				expect(e.userMessage).not.toMatch(/\bGCP\b/);
			}
		}
	});
});

describe("ApiError", () => {
	it("is an Error subclass", () => {
		const e = new ApiError({
			status: 500,
			code: "x",
			userMessage: "boom",
			retryable: true,
		});
		expect(e).toBeInstanceOf(Error);
	});

	it("uses userMessage as the Error.message so console.error prints something useful", () => {
		const e = new ApiError({
			status: 500,
			code: "x",
			userMessage: "boom",
			retryable: true,
		});
		expect(e.message).toBe("boom");
	});

	it("preserves all four fields", () => {
		const e = new ApiError({
			status: 402,
			code: "card_declined",
			userMessage: "Card declined",
			retryable: true,
		});
		expect(e.status).toBe(402);
		expect(e.code).toBe("card_declined");
		expect(e.userMessage).toBe("Card declined");
		expect(e.retryable).toBe(true);
	});
});

describe("BackendClient — a give session from inside the live-stream player", () => {
	let fetchSpy: FetchSpy;

	beforeEach(() => {
		fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(makeResponse(200, { status: "ok" }));
	});

	afterEach(() => {
		fetchSpy.mockRestore();
	});

	it("sends the session, never a publishable key, and never credentials", async () => {
		const client = new BackendClient({
			giveSession: "lgs1.payload.signature",
			baseUrl: "https://api.dev.1stflock.com",
		});
		await client.getConfig();
		const [url, init] = fetchSpy.mock.calls[0] ?? [];
		expect(String(url)).toBe("https://api.dev.1stflock.com/v1/embed/config");
		const headers = (init as RequestInit).headers as Record<string, string>;
		expect(headers["X-Flock-Give-Session"]).toBe("lgs1.payload.signature");
		expect("X-Flock-Pk" in headers).toBe(false);
		expect((init as RequestInit).credentials).toBe("omit");
	});

	it("keeps sending the publishable key, and only it, for a key", async () => {
		const client = new BackendClient({ publishableKey: "pk_test_abc" });
		await client.getConfig();
		const [, init] = fetchSpy.mock.calls[0] ?? [];
		const headers = (init as RequestInit).headers as Record<string, string>;
		expect(headers["X-Flock-Pk"]).toBe("pk_test_abc");
		expect("X-Flock-Give-Session" in headers).toBe(false);
	});

	it("refuses to be built with both, or with neither", () => {
		expect(
			() =>
				new BackendClient({
					publishableKey: "pk_test_abc",
					giveSession: "lgs1.a.b",
				}),
		).toThrow();
		expect(() => new BackendClient({} as never)).toThrow();
	});

	it("tells a donor an ended session has ended, in plain words", async () => {
		fetchSpy.mockResolvedValueOnce(
			makeResponse(410, { detail: "session expired" }),
		);
		const client = new BackendClient({ giveSession: "lgs1.a.b" });
		await expect(client.getConfig()).rejects.toMatchObject({
			status: 410,
			userMessage:
				"This donation flow has expired. Please refresh and try again.",
		});
	});
});
