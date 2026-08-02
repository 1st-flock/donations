/**
 * `Client` — entry point for the Donations Embed Customer SDK.
 *
 * Every method maps to a documented endpoint under the `/v1/embed/` path
 * prefix. All inputs and outputs are typed via the shapes in
 * `models/`. Errors surface as typed exceptions from `errors.ts`.
 *
 * Example:
 * ```ts
 * import { Client } from "@1st-flock/donations-embed-node";
 *
 * const client = new Client({ apiKey: process.env.FLOCK_SECRET_KEY! });
 * const page = await client.listDonations({ limit: 20 });
 * for (const donation of page.donations) {
 *   console.log(donation.id, donation.gross_amount_cents);
 * }
 * ```
 */

import { type FetchLike, HttpTransport, type Logger } from "./_http.js";
import type {
	Donation,
	DonationListResponse,
	RefundResponse,
} from "./models/donations.js";
import type {
	RecurringCancelResponse,
	RecurringListResponse,
	RecurringStatus,
} from "./models/recurring.js";
import type {
	TestableWebhookEventType,
	WebhookTestResponse,
} from "./models/webhook-test.js";

/**
 * Resolved environment for a {@link Client}. Derived from the secret-key
 * prefix at construction time and surfaced via
 * {@link Client.environment}.
 *
 * - `"live"` — constructed with a `sk_live_*` production key. All API
 *   traffic, processor charges, Plaid transfers, and webhook deliveries on
 *   this client target production.
 * - `"test"` — constructed with a `sk_test_*` sandbox key. All API
 *   traffic, processor activity, and webhook deliveries target the
 *   sandbox environment.
 */
export type Environment = "live" | "test";

/** Constructor options for {@link Client}. */
export interface ClientOptions {
	/** Secret API key (`sk_live_*` or `sk_test_*`). */
	apiKey: string;
	/**
	 * API base URL. Defaults to `https://api.1stflock.com`; point at
	 * `https://api.sandbox.1stflock.com` to hit the sandbox environment.
	 */
	baseUrl?: string;
	/**
	 * Optional `fetch` implementation override. Defaults to the global
	 * `fetch` shipped in Node 18+. Useful for tests, custom retry/proxy
	 * stacks, or alternative runtimes.
	 */
	fetch?: FetchLike;
	/**
	 * Number of retries on retryable failures (5xx + transient network
	 * errors). The original attempt counts separately — `retries: 3`
	 * performs at most 4 requests. Defaults to 3.
	 */
	retries?: number;
	/** Per-request timeout in milliseconds. Defaults to 30000. */
	timeout?: number;
	/**
	 * Optional logger. Used at DEBUG for transient transport errors that
	 * trigger a retry. Defaults to a no-op.
	 */
	logger?: Logger;
}

/** Optional inputs supported by `listDonations`. */
export interface ListDonationsParams {
	cursor?: string;
	limit?: number;
	fundId?: string;
	donorEmail?: string;
}

/** Optional inputs supported by `refundDonation`. */
export interface RefundDonationParams {
	/**
	 * Refund amount in cents. Omit (or pass `null` / `undefined`) to
	 * refund the full donation. When supplied, must be >= 1.
	 */
	amountCents?: number;
	/** Optional internal note attached to the refund record. */
	reason?: string;
}

/** Optional inputs supported by `listRecurring`. */
export interface ListRecurringParams {
	cursor?: string;
	limit?: number;
	status?: RecurringStatus;
}

/** Per-call options that can carry an idempotency key. */
export interface IdempotentCallOptions {
	idempotencyKey?: string;
}

/**
 * Reject `pk_*` keys, missing keys, and other obviously-wrong inputs,
 * and resolve the environment from the key prefix.
 *
 * The customer SDK requires a secret key (`sk_live_*` or `sk_test_*`).
 * We catch the wrong shape at construction time so callers don't see a
 * confusing 401 from the platform.
 *
 * @returns The resolved {@link Environment} for this key.
 * @throws {TypeError} If `apiKey` is not a non-empty string starting
 *   with `sk_live_` or `sk_test_`.
 */
function environmentFromSecretKey(apiKey: unknown): Environment {
	if (typeof apiKey !== "string" || apiKey.length === 0) {
		throw new TypeError("apiKey must be a non-empty string");
	}
	if (apiKey.startsWith("sk_live_")) {
		return "live";
	}
	if (apiKey.startsWith("sk_test_")) {
		return "test";
	}
	throw new TypeError(
		"apiKey must be a secret key (sk_live_… or sk_test_…); publishable keys (pk_…) are browser-only and not accepted server-side",
	);
}

/**
 * `Client` — typed access to the Donations Embed Customer SDK endpoints.
 *
 * The constructor parses the secret-key prefix and exposes the resolved
 * environment via {@link Client.environment}. The same API host
 * (`api.1stflock.com`) is used in both environments — the platform
 * routes between production and sandbox processors based on the
 * supplied secret key.
 */
export class Client {
	/**
	 * Resolved environment (`"live"` or `"test"`) derived from the
	 * supplied secret key. Read-only; set once in the constructor.
	 */
	readonly environment: Environment;

	private readonly transport: HttpTransport;

	constructor(options: ClientOptions) {
		this.environment = environmentFromSecretKey(options.apiKey);
		this.transport = new HttpTransport({
			apiKey: options.apiKey,
			baseUrl: options.baseUrl,
			fetch: options.fetch,
			maxRetries: options.retries,
			timeoutMs: options.timeout,
			logger: options.logger,
		});
	}

	// ---------------------------------------------------------------- donations

	/**
	 * List donations, ordered `(created_at DESC, id DESC)`.
	 *
	 * @param params - Optional cursor / limit / fund / donor filters.
	 * @returns A page of donations plus an optional `next_cursor`.
	 */
	listDonations(
		params: ListDonationsParams = {},
	): Promise<DonationListResponse> {
		return this.transport.request<DonationListResponse>({
			method: "GET",
			path: "/v1/embed/donations",
			query: {
				cursor: params.cursor,
				limit: params.limit,
				fund_id: params.fundId,
				donor_email: params.donorEmail,
			},
		});
	}

	/**
	 * Fetch a single donation by ID.
	 *
	 * Cross-organization access collapses to `404` (raises
	 * {@link NotFoundError}).
	 */
	getDonation(donationId: string): Promise<Donation> {
		return this.transport.request<Donation>({
			method: "GET",
			path: `/v1/embed/donations/${encodeURIComponent(donationId)}`,
		});
	}

	/**
	 * Refund a donation in full or part.
	 *
	 * @param donationId - The donation to refund.
	 * @param params - Optional amount + reason.
	 * @param options - Optional idempotency key (use
	 *   {@link idempotencyKey} to generate one tagged with a use-case
	 *   prefix).
	 * @returns The {@link RefundResponse} describing the issued refund.
	 *   Idempotent replays return the original response without
	 *   re-contacting the gateway.
	 */
	refundDonation(
		donationId: string,
		params: RefundDonationParams = {},
		options: IdempotentCallOptions = {},
	): Promise<RefundResponse> {
		const body: Record<string, unknown> = {};
		if (params.amountCents !== undefined) {
			body.amount_cents = params.amountCents;
		}
		if (params.reason !== undefined) {
			body.reason = params.reason;
		}
		return this.transport.request<RefundResponse>({
			method: "POST",
			path: `/v1/embed/donations/${encodeURIComponent(donationId)}/refund`,
			body,
			idempotencyKey: options.idempotencyKey,
		});
	}

	// ----------------------------------------------------------------- recurring

	/**
	 * List recurring schedules, ordered `(created_at DESC, id DESC)`.
	 *
	 * @returns A page of recurring schedules plus an optional `next_cursor`.
	 */
	listRecurring(
		params: ListRecurringParams = {},
	): Promise<RecurringListResponse> {
		return this.transport.request<RecurringListResponse>({
			method: "GET",
			path: "/v1/embed/recurring",
			query: {
				cursor: params.cursor,
				limit: params.limit,
				status: params.status,
			},
		});
	}

	/**
	 * Cancel a recurring schedule.
	 *
	 * Idempotent: a second call against an already-cancelled schedule
	 * returns `already_cancelled: true` without re-emitting a webhook.
	 */
	cancelRecurring(
		recurringId: string,
		options: IdempotentCallOptions = {},
	): Promise<RecurringCancelResponse> {
		return this.transport.request<RecurringCancelResponse>({
			method: "POST",
			path: `/v1/embed/recurring/${encodeURIComponent(recurringId)}/cancel`,
			idempotencyKey: options.idempotencyKey,
		});
	}

	// ------------------------------------------------------------------ webhooks

	/**
	 * Queue a synthetic webhook event for delivery.
	 *
	 * The synthetic event's `data.object.synthetic` flag is set so
	 * downstream code can branch on it during integration testing.
	 *
	 * @param eventType - Which event type to fire. Defaults to
	 *   `"donation.created"`.
	 */
	testWebhook(
		eventType: TestableWebhookEventType = "donation.created",
	): Promise<WebhookTestResponse> {
		return this.transport.request<WebhookTestResponse>({
			method: "POST",
			path: "/v1/embed/webhooks/test",
			body: { event_type: eventType },
		});
	}
}
