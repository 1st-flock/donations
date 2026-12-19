/**
 * `BackendClient` — thin typed wrapper around `fetch()` for the four
 * browser-cohort endpoints the donor flow consumes:
 *
 *   - `GET  /v1/embed/config`              — org profile, theme, funds, rates
 *   - `GET  /v1/embed/funds`               — fund list
 *   - `POST /v1/embed/sessions`            — start session, get tokens
 *   - `POST /v1/embed/sessions/:id/confirm`— submit tokenized payment
 *
 * Authentication: `Authorization: Bearer <publishable_key>`. The publishable
 * key is bound to a list of Origin headers server-side; the browser already
 * sends Origin on every CORS request so we don't add it ourselves.
 *
 * Error mapping (per spec §6.3):
 *   - `402` → "Your card was declined. Try a different card or use bank
 *     transfer." (override with server `user_message` when present)
 *   - `410` → "This donation flow has expired. Please refresh and try
 *     again."
 *   - `429` → "Too many requests. Please try again in a minute."
 *   - `503` → "Donations are temporarily unavailable. Please try again
 *     shortly."
 *   - other 4xx → server-provided `message` (or generic fallback)
 *   - other 5xx → "Something went wrong. Please try again."
 *   - network failure → status `0`, code `network_error`, retryable=true
 *
 * Vendor-visibility note: NONE of the user messages here mention any
 * third-party vendor by name. Per 1st Flock's vendor-neutrality policy,
 * customer-facing strings always say "card" / "bank transfer", never the
 * processor or bank-link service brand.
 */

import { DEFAULT_API_BASE_URL, EMBED_VERSION } from "../constants.js";

// ---------------------------------------------------------------------------
// Wire types — shapes mirror openapi.yaml
// ---------------------------------------------------------------------------

export interface EmbedOrg {
	id: string;
	name: string;
	logo_url?: string | null;
}

export interface EmbedFund {
	id: string;
	name: string;
	is_default: boolean;
}

export interface EmbedFeeBreakdown {
	gross_cents: number;
	fee_cents: number;
	net_cents: number;
}

export interface EmbedFeePreview {
	card: EmbedFeeBreakdown;
	ach: EmbedFeeBreakdown;
}

export interface EmbedRates {
	card_pct: number;
	card_fixed_cents: number;
	ach_pct: number;
	ach_fixed_cents: number;
	ach_cap_cents?: number | null;
	/**
	 * 1st Flock platform fee, folded into the donor-covered-fees gross-up so
	 * the embed shows and charges the same total as the donate modal +
	 * /calculate-fees preview. Decimal fraction + integer cents (e.g. 0.01 =>
	 * 1%, 20 => $0.20). Optional for wire back-compat with older API builds.
	 */
	platform_fee_pct?: number;
	platform_fee_fixed_cents?: number;
}

export interface EmbedTax {
	ein?: string | null;
	deductible: boolean;
}

/**
 * Per-method donor-facing availability flags. The embed widget MUST
 * hide the corresponding payment-method tab when the flag is false.
 * processor underwrites card and ACH independently — card boards
 * immediately at merchant boarding; ACH flips later after a separate
 * underwriting cycle on the bank side. Donors who try to pay via a
 * method that hasn't activated would hit a processor error at submit
 * time, so the option must not be surfaced until the flag is true.
 *
 * Optional for backward-compat with older backend versions that
 * predate the split. When undefined, callers should treat both
 * methods as accepted (legacy single-channel behavior).
 */
export interface EmbedPaymentMethods {
	card: boolean;
	ach: boolean;
}

export interface EmbedConfig {
	organization: EmbedOrg;
	theme: Record<string, unknown>;
	/**
	 * Hub-managed theme overrides. The customer can set
	 * `trust_footer_visible: false` here for white-label deployments
	 * (drops the "Processed by 1st Flock" footer); other keys are
	 * theme-token overrides consumed by the theme-resolver.
	 */
	theme_json?: { trust_footer_visible?: boolean; [k: string]: unknown } | null;
	suggested_amounts_cents: number[];
	frequencies: Array<"one_time" | "weekly" | "monthly" | "annual">;
	funds: EmbedFund[];
	rates: EmbedRates;
	card_tokenization_public_key: string;
	/**
	 * Where the card tokenizer script lives and the window global it defines
	 * (see `processor-sdk.ts`). Optional: an API from before these fields
	 * leaves them out, and the card form then cannot load.
	 */
	card_tokenizer_script_url?: string | null;
	card_tokenizer_global?: string | null;
	tax: EmbedTax;
	payment_methods?: EmbedPaymentMethods;
	/**
	 * Present only for a give session from inside a live stream's player.
	 * `name_on_screen`: the form may offer "Show my name on screen"
	 * (confirm's `show_name_on_screen`); an API that does not say so would
	 * ignore the choice, so the form does not offer it.
	 */
	live_stream?: { name_on_screen: boolean } | null;
}

export interface SessionCreateInput {
	draft_amount_cents?: number | null;
	draft_fund_ids?: string[] | null;
	ach?: boolean;
}

export interface SessionCreated {
	session_id: string;
	expires_at: string;
	card_tokenization_public_key: string;
	/**
	 * Where the card tokenizer script lives and the window global it defines
	 * (see `processor-sdk.ts`). Optional: an API from before these fields
	 * leaves them out, and the card form then cannot load.
	 */
	card_tokenizer_script_url?: string | null;
	card_tokenizer_global?: string | null;
	bank_link_token?: string | null;
}

export interface ConfirmAddress {
	line1: string;
	line2?: string | null;
	city: string;
	state: string;
	postal_code: string;
	country: string;
}

export interface ConfirmDonor {
	name: string;
	/** The names apart, as typed (never for an anonymous gift): what a live-stream gift's name is built from. */
	first_name?: string;
	last_name?: string;
	/**
	 * Donor email. Optional when ``is_anonymous=true`` on the parent
	 * ``ConfirmInput``; required for non-anonymous donations.
	 */
	email?: string;
	address?: ConfirmAddress | null;
}

export interface ConfirmAllocation {
	fund_id: string;
	amount_cents: number;
}

/**
 * Masked card metadata captured at tokenization. Lets the embed API
 * short-circuit billing-entry creation when the same card already exists
 * in the donor's vault. None of these fields are PCI-restricted — the
 * printed last4 + network (and expiry when available). The browser-side
 * tokenized result does not expose card expiry, so exp is optional; the
 * server recovers it from the stored payment method when omitted.
 */
export interface ConfirmCardMetadata {
	last4: string;
	brand: string;
	exp_month?: number;
	exp_year?: number;
}

export interface ConfirmCardPayment {
	type: "card";
	/** Stored payment-method id (a vault handle), not a single-use token. */
	card_token: string;
	/** Merchant-scoped customer that owns the payment method. */
	processor_customer_id?: string;
	card_metadata?: ConfirmCardMetadata;
}

/** Donor-typed bank details for the manual ACH path (no Plaid). */
export interface ConfirmManualAchDetails {
	holder_name: string;
	routing_number: string;
	account_number: string;
	account_type: "checking" | "savings";
	holder_type: "personal" | "business";
}

export interface ConfirmAchPayment {
	type: "ach";
	/**
	 * Plaid-verified path — both present together. Optional so the manual
	 * path can omit them; the API requires exactly one of (the Plaid pair)
	 * or ``manual``.
	 */
	bank_public_token?: string;
	bank_account_id?: string;
	/** Manual-entry path — donor typed routing/account; tokenized server-side. */
	manual?: ConfirmManualAchDetails;
}

export type ConfirmPayment = ConfirmCardPayment | ConfirmAchPayment;

export interface ConfirmInput {
	donor: ConfirmDonor;
	allocations: ConfirmAllocation[];
	/**
	 * The embed is one-time only. Embed donors are guests with no
	 * platform account, so a recurring schedule created here would
	 * belong to nobody; the API rejects any non-``one_time`` confirm.
	 */
	frequency: "one_time";
	cover_fees?: boolean;
	/**
	 * When true, ``donor.email`` may be omitted and the church receives an
	 * "Anonymous Donor" receipt.
	 */
	is_anonymous?: boolean;
	/**
	 * A gift given inside a live stream's player: the donor ticked "Show my
	 * name on screen". Sent only then, and never for an anonymous gift.
	 */
	show_name_on_screen?: boolean;
	/**
	 * With show_name_on_screen: the name the form showed the donor it would
	 * show ("Jane D."). The gift is named only when the server's own name for
	 * them is exactly this -- never more than the donor agreed to.
	 */
	shown_name?: string;
	payment: ConfirmPayment;
}

export interface ConfirmPaymentMethod {
	type: "card" | "ach";
	last4: string;
	brand?: string | null;
}

export interface ConfirmResponse {
	confirmation_id: string;
	donation_id: string;
	base_amount_cents: number;
	fee_cents: number;
	amount_charged_cents: number;
	payment_method: ConfirmPaymentMethod;
	/**
	 * Kept for wire compatibility. The embed only creates one-time
	 * donations, so this is always null on new confirms.
	 */
	recurring_id?: string | null;
}

export type FundList = EmbedFund[];

// ---------------------------------------------------------------------------
// ApiError
// ---------------------------------------------------------------------------

export interface ApiErrorInit {
	status: number;
	code: string;
	userMessage: string;
	retryable: boolean;
	details?: Record<string, unknown>;
}

/**
 * Typed error thrown by `BackendClient` for every non-2xx response and
 * every network failure. `userMessage` is donor-safe and vendor-neutral;
 * `code` is a stable identifier suitable for analytics and i18n keys.
 */
export class ApiError extends Error {
	readonly status: number;
	readonly code: string;
	readonly userMessage: string;
	readonly retryable: boolean;
	readonly details?: Record<string, unknown>;

	constructor(init: ApiErrorInit) {
		super(init.userMessage);
		this.name = "ApiError";
		this.status = init.status;
		this.code = init.code;
		this.userMessage = init.userMessage;
		this.retryable = init.retryable;
		this.details = init.details;
	}
}

// ---------------------------------------------------------------------------
// Status → user-facing message defaults (spec §6.3)
// ---------------------------------------------------------------------------

const USER_MESSAGE_FOR_STATUS: Record<number, string> = {
	402: "Your card was declined. Try a different card or use bank transfer.",
	410: "This donation flow has expired. Please refresh and try again.",
	429: "Too many requests. Please try again in a minute.",
	503: "Donations are temporarily unavailable. Please try again shortly.",
};

const GENERIC_4XX_MESSAGE = "Something went wrong with your request.";
const GENERIC_5XX_MESSAGE = "Something went wrong. Please try again.";

function defaultUserMessageFor(status: number): string {
	if (USER_MESSAGE_FOR_STATUS[status]) return USER_MESSAGE_FOR_STATUS[status];
	if (status >= 500) return GENERIC_5XX_MESSAGE;
	return GENERIC_4XX_MESSAGE;
}

function defaultRetryableFor(status: number): boolean {
	if (status === 429) return true;
	if (status >= 500) return true;
	return false;
}

// ---------------------------------------------------------------------------
// BackendClient
// ---------------------------------------------------------------------------

export interface BackendClientOptions {
	/**
	 * The church's publishable key (`pk_live_…` / `pk_test_…`), for the embed
	 * on a church's own website. Exactly one of this and `giveSession`.
	 */
	publishableKey?: string;
	/**
	 * A give session (`lgs1.…`) the live-stream player's server made for one
	 * broadcast, for the give frame inside the player. Sent as
	 * `X-Flock-Give-Session`; the church comes from it, server-side.
	 */
	giveSession?: string;
	/** Override the default `https://api.1stflock.com` base URL (e.g. for sandbox). */
	baseUrl?: string;
	/** Override fetch — useful for tests; defaults to global `fetch`. */
	fetch?: typeof globalThis.fetch;
}

export class BackendClient {
	private readonly auth: { header: string; value: string };
	private readonly baseUrl: string;
	private readonly _fetch: typeof globalThis.fetch;

	constructor(opts: BackendClientOptions) {
		const hasKey = typeof opts.publishableKey === "string";
		const hasSession = typeof opts.giveSession === "string";
		if (hasKey === hasSession) {
			throw new Error(
				"BackendClient needs a publishable key or a give session, not both and not neither.",
			);
		}
		this.auth = hasSession
			? { header: "X-Flock-Give-Session", value: opts.giveSession as string }
			: { header: "X-Flock-Pk", value: opts.publishableKey as string };
		// Normalize baseUrl by stripping a trailing slash so callers can pass
		// either form without producing `//v1/...` URLs.
		this.baseUrl = (opts.baseUrl ?? DEFAULT_API_BASE_URL).replace(/\/$/, "");
		// Bind to globalThis so tests that spy on `globalThis.fetch` after
		// construction see their spy invoked.
		this._fetch =
			opts.fetch ??
			((input: RequestInfo | URL, init?: RequestInit) =>
				globalThis.fetch(input, init));
	}

	getConfig(): Promise<EmbedConfig> {
		return this.request<EmbedConfig>("GET", "/v1/embed/config");
	}

	/**
	 * Server-computed fee preview (integer cents), LIVE and uncached. The
	 * fee UI displays these verbatim so the donor sees exactly the cent the
	 * server charges for this merchant's current rate — no client gross-up,
	 * no cached rates, no float rounding.
	 */
	calculateFees(
		amountCents: number,
		donorCoversFees: boolean,
	): Promise<EmbedFeePreview> {
		return this.request<EmbedFeePreview>("POST", "/v1/embed/calculate-fees", {
			amount_cents: amountCents,
			donor_covers_fees: donorCoversFees,
		});
	}

	listFunds(): Promise<FundList> {
		return this.request<FundList>("GET", "/v1/embed/funds");
	}

	createSession(input: SessionCreateInput = {}): Promise<SessionCreated> {
		return this.request<SessionCreated>("POST", "/v1/embed/sessions", input);
	}

	confirmSession(
		sessionId: string,
		input: ConfirmInput,
	): Promise<ConfirmResponse> {
		const path = `/v1/embed/sessions/${encodeURIComponent(sessionId)}/confirm`;
		return this.request<ConfirmResponse>("POST", path, input);
	}

	private async request<T>(
		method: "GET" | "POST",
		path: string,
		body?: unknown,
	): Promise<T> {
		const url = `${this.baseUrl}${path}`;
		// Browser-cohort auth: pk goes in the X-Flock-Pk header (NOT
		// Authorization: Bearer — that header is reserved for the
		// SDK-server cohort with sk_… secret keys; require_pk on the
		// API side rejects pk_… via Bearer with a 401). See
		// `app/services/finance/embed/auth.py::require_pk`.
		// A give session (the give frame inside the live-stream player) goes
		// in X-Flock-Give-Session instead, and never with cookies.
		const headers: Record<string, string> = {
			[this.auth.header]: this.auth.value,
			"Content-Type": "application/json",
			"X-1stFlock-Embed-Version": EMBED_VERSION,
		};
		const init: RequestInit = { method, headers };
		if (this.auth.header === "X-Flock-Give-Session") {
			init.credentials = "omit";
		}
		if (body !== undefined && method !== "GET") {
			init.body = JSON.stringify(body);
		}
		let response: Response;
		try {
			response = await this._fetch(url, init);
		} catch (err) {
			throw new ApiError({
				status: 0,
				code: "network_error",
				userMessage:
					"Connection problem. Please check your network and try again.",
				retryable: true,
				details: { cause: err instanceof Error ? err.message : String(err) },
			});
		}
		if (!response.ok) {
			throw await this.toApiError(response);
		}
		// 204 No Content edge case: return empty object; callers that expect
		// shaped responses won't hit this path on Plan 4D's four endpoints.
		if (response.status === 204) {
			return {} as T;
		}
		return (await response.json()) as T;
	}

	private async toApiError(res: Response): Promise<ApiError> {
		const status = res.status;
		let parsed: {
			code?: string;
			error_code?: string;
			message?: string;
			user_message?: string;
			retryable?: boolean;
			details?: Record<string, unknown>;
		} = {};
		const text = await res.text().catch(() => "");
		if (text) {
			try {
				parsed = JSON.parse(text);
			} catch {
				// Non-JSON body — fall through to status defaults.
			}
		}
		const code = parsed.error_code ?? parsed.code ?? `http_${status}`;
		// Prefer server-provided user_message (ConfirmFailure shape) when
		// present; otherwise fall back to the generic 4xx server `message`
		// for non-special-cased status codes; otherwise to the spec-default
		// per status code.
		let userMessage: string;
		if (parsed.user_message) {
			userMessage = parsed.user_message;
		} else if (
			parsed.message &&
			!USER_MESSAGE_FOR_STATUS[status] &&
			status < 500
		) {
			userMessage = parsed.message;
		} else {
			userMessage = defaultUserMessageFor(status);
		}
		const retryable =
			typeof parsed.retryable === "boolean"
				? parsed.retryable
				: defaultRetryableFor(status);
		return new ApiError({
			status,
			code,
			userMessage,
			retryable,
			details: parsed.details,
		});
	}
}
