/**
 * React-mount glue layer.
 *
 * Mounts the SAME React `DonationFlow` from `@1st-flock/donations` that the
 * public donate page uses, inside a `<flock-donate>` element. This is the
 * single point at which the SDK and the public donate page converge: any
 * UI/behavior change to `@1st-flock/donations` shows up in BOTH surfaces
 * automatically.
 *
 * The Lit shell handles attributes, render-mode (inline/modal/drawer),
 * publishable-key validation, theme detection, and the BackendClient
 * lifecycle. This module knows nothing about Lit — it takes a plain DOM
 * container and a small config object and returns an `unmount()` handle.
 *
 * Service-function wiring (the lever that makes "guest mode" pull data
 * from the embed-cohort `/v1/embed/sessions` endpoints rather than the
 * public-donate-page's slug-based `/v1/finance/donations/{church_id}`
 * endpoints):
 *   - getPlatformFees   → BackendClient.getConfig().rates  (transformed)
 *   - getPlaidLinkToken → BackendClient.createSession({ach:true})
 *   - onCreateDonation  → BackendClient.createSession() then confirmSession()
 */

import {
	type CreateDonationData,
	type CreateRecurringDonationData,
	DonationFlow,
	type DonationPageInfo,
	DonationProvider,
	type FundAllocation,
	type PaymentMethodType,
	type PlatformFees,
} from "@1st-flock/donations";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { type Root, createRoot } from "react-dom/client";

import type {
	BackendClient,
	ConfirmAllocation,
	ConfirmInput,
	EmbedConfig,
} from "./api/backend-client.js";

// ---------------------------------------------------------------------------
// Turnstile bot-protection (invisible widget, one per page)
// ---------------------------------------------------------------------------

/**
 * Minimal Cloudflare Turnstile helper for the SDK context. Mirrors the
 * logic in the finance-app ``useTurnstile`` hook but as plain functions
 * so it can be called from the non-React confirm callbacks.
 *
 * The site key is read from the ``data-turnstile-site-key`` attribute on
 * the ``<flock-donate>`` element (set by the host page), falling back to
 * the ``EMBED_TURNSTILE_SITE_KEY`` constant baked at build time. When
 * neither is present the helper returns ``undefined`` (fail-open, same
 * as the backend with no secret configured).
 *
 * The widget is mounted invisible into a hidden div appended to
 * ``document.body``; it is shared across all ``<flock-donate>``
 * instances on the page.
 */

declare global {
	interface Window {
		turnstile?: {
			render: (
				container: HTMLElement,
				options: {
					sitekey: string;
					execution: "execute" | "render";
					action?: string;
					callback: (token: string) => void;
					"error-callback": (code: string) => void;
					"expired-callback": () => void;
					size: "invisible";
				},
			) => string;
			execute: (widgetId: string, opts?: { action?: string }) => void;
			reset: (widgetId: string) => void;
		};
	}
}

const TURNSTILE_SCRIPT_SRC =
	"https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TURNSTILE_CONTAINER_ID = "flock-donate-turnstile-invisible";

let _tsScriptPromise: Promise<void> | null = null;
let _tsWidgetId: string | null = null;
let _tsPending: Array<{
	resolve: (t: string) => void;
	reject: (e: Error) => void;
}> = [];

function _loadTurnstileScript(siteKey: string): Promise<void> {
	if (_tsScriptPromise) return _tsScriptPromise;
	if (typeof window === "undefined")
		return Promise.reject(new Error("no window"));
	if (window.turnstile) {
		_ensureTsWidget(siteKey);
		_tsScriptPromise = Promise.resolve();
		return _tsScriptPromise;
	}
	_tsScriptPromise = new Promise<void>((resolve, reject) => {
		const existing = document.querySelector(
			`script[src="${TURNSTILE_SCRIPT_SRC}"]`,
		) as HTMLScriptElement | null;
		if (existing) {
			existing.addEventListener("load", () => {
				_ensureTsWidget(siteKey);
				resolve();
			});
			existing.addEventListener("error", () =>
				reject(new Error("Turnstile script load failed")),
			);
			return;
		}
		const s = document.createElement("script");
		s.src = TURNSTILE_SCRIPT_SRC;
		s.async = true;
		s.addEventListener("load", () => {
			_ensureTsWidget(siteKey);
			resolve();
		});
		s.addEventListener("error", () => {
			_tsScriptPromise = null;
			reject(new Error("Turnstile script load failed"));
		});
		document.head.appendChild(s);
	});
	return _tsScriptPromise;
}

function _ensureTsWidget(siteKey: string): void {
	if (_tsWidgetId !== null) return;
	if (!window.turnstile) return;
	let container = document.getElementById(
		TURNSTILE_CONTAINER_ID,
	) as HTMLElement | null;
	if (!container) {
		container = document.createElement("div");
		container.id = TURNSTILE_CONTAINER_ID;
		container.style.cssText =
			"position:absolute;width:0;height:0;overflow:hidden;";
		document.body.appendChild(container);
	}
	_tsWidgetId = window.turnstile.render(container, {
		sitekey: siteKey,
		execution: "execute",
		action: "donation-charge",
		size: "invisible",
		callback: (token) => {
			const pending = _tsPending.splice(0);
			for (const p of pending) p.resolve(token);
			if (_tsWidgetId !== null) window.turnstile?.reset(_tsWidgetId);
		},
		"error-callback": (code) => {
			const pending = _tsPending.splice(0);
			for (const p of pending)
				p.reject(new Error(`Turnstile challenge failed: ${code}`));
			if (_tsWidgetId !== null) window.turnstile?.reset(_tsWidgetId);
		},
		"expired-callback": () => {
			const pending = _tsPending.splice(0);
			for (const p of pending) p.reject(new Error("Turnstile token expired"));
			if (_tsWidgetId !== null) window.turnstile?.reset(_tsWidgetId);
		},
	});
}

/**
 * Obtain a fresh Turnstile token. Returns ``undefined`` when no site key
 * is available (dev / unconfigured). The token is single-use — the
 * widget auto-resets after firing the callback.
 */
async function getTurnstileToken(
	siteKey: string | undefined,
): Promise<string | undefined> {
	if (!siteKey) return undefined;
	try {
		await _loadTurnstileScript(siteKey);
	} catch {
		return undefined;
	}
	if (!window.turnstile || !_tsWidgetId) return undefined;
	return new Promise<string>((resolve, reject) => {
		_tsPending.push({ resolve, reject });
		if (_tsWidgetId) {
			window.turnstile!.execute(_tsWidgetId, { action: "donation-charge" });
		}
	});
}

// ---------------------------------------------------------------------------
// Theme handling
// ---------------------------------------------------------------------------

export type ThemeMode = "light" | "dark" | "auto";

/**
 * Apply the resolved theme to the wrapper element.
 *
 * The shared library's Tailwind utilities respond to a `.dark` class on
 * any ancestor (we configure this in the bundled CSS — see
 * `scripts/build-css.mjs`). For `mode="auto"` we follow the customer
 * page's existing convention (`document.documentElement.classList.contains("dark")`)
 * and fall back to `prefers-color-scheme: dark`. For explicit
 * `mode="light"` / `mode="dark"` we force-apply the class on the wrapper
 * so the donor card opts out of the page-level theme.
 */
export function resolveDarkMode(mode: ThemeMode): boolean {
	if (mode === "dark") return true;
	if (mode === "light") return false;
	if (typeof document !== "undefined") {
		if (document.documentElement.classList.contains("dark")) return true;
	}
	if (typeof window !== "undefined" && window.matchMedia) {
		return window.matchMedia("(prefers-color-scheme: dark)").matches;
	}
	return false;
}

// ---------------------------------------------------------------------------
// Config translation: EmbedConfig → DonationPageInfo
// ---------------------------------------------------------------------------

/**
 * Convert the embed-cohort `/v1/embed/config` response into the
 * `DonationPageInfo` shape the shared library's `<DonationFlow>` expects.
 * This keeps the two API surfaces (embed-cohort vs public-cohort) feeding
 * the same UI tree without diverging.
 *
 * Cents → dollars conversion: the embed API talks cents (more precision,
 * fewer floating-point hazards on the wire); the React lib talks dollars
 * (because that's what the public-donate API returns). We do the
 * conversion here, in one place.
 */
export function embedConfigToDonationPageInfo(
	config: EmbedConfig,
	overrides: Partial<DonationPageInfo> = {},
): DonationPageInfo {
	// Per-method availability from the backend's
	// ``MerchantAccount.card_enabled`` / ``.ach_enabled`` columns. The
	// donations API returns these inside ``payment_methods`` on
	// ``EmbedConfigResponse``. We surface them as ``accept_card`` /
	// ``accept_ach`` on the shared lib's ``DonationPageInfo`` so the
	// inner ``PaymentMethodSelector`` can hide whichever tab is not
	// live for this merchant.
	//
	// Older backend versions that predate the split won't return the
	// ``payment_methods`` field. Default both to true in that case so
	// the embed continues to render exactly like before (single-channel
	// gated only by ``donations_enabled``).
	const acceptCard = config.payment_methods?.card ?? true;
	const acceptAch = config.payment_methods?.ach ?? true;
	return {
		church_id: config.organization.id,
		church_name: config.organization.name,
		donations_enabled: true,
		accept_card: acceptCard,
		accept_ach: acceptAch,
		allow_guest_donations: true,
		allow_anonymous_donations: true,
		allow_donor_covered_fees: true,
		allow_recurring_donations: true,
		minimum_donation: 1,
		maximum_donation: null,
		suggested_amounts: config.suggested_amounts_cents.map((c) =>
			Math.round(c / 100),
		),
		thank_you_message: null,
		donation_page_message: null,
		primary_color:
			(config.theme_json?.primary_color as string | undefined) ??
			(typeof config.theme === "object" && config.theme !== null
				? ((config.theme as Record<string, unknown>).primary_color as
						| string
						| undefined)
				: undefined) ??
			null,
		logo_url: config.organization.logo_url ?? null,
		funds: config.funds.map((f) => ({
			id: f.id,
			name: f.name,
			description: null,
		})),
		processor_public_key: config.card_tokenization_public_key,
		...overrides,
	};
}

// ---------------------------------------------------------------------------
// Service-function wiring
// ---------------------------------------------------------------------------

/**
 * Build a `getPlatformFees` callback that returns rate data sourced from
 * the embed `/v1/embed/config` cache (we already fetched it once on
 * mount; no need to round-trip again).
 */
function buildGetPlatformFees(
	config: EmbedConfig,
): () => Promise<PlatformFees> {
	return async () => ({
		// `useFeeCalculation` treats `*_fee_percent` as PERCENT (e.g. 2.9
		// for 2.9%) and divides by 100 internally; the embed API returns
		// the same rate as a DECIMAL (0.029). Multiply by 100 to bridge.
		card_fee_percent: Number(config.rates.card_pct) * 100,
		card_fee_fixed: config.rates.card_fixed_cents / 100,
		ach_fee_percent: Number(config.rates.ach_pct) * 100,
		ach_fee_fixed: config.rates.ach_fixed_cents / 100,
		ach_fee_cap: (config.rates.ach_cap_cents ?? 0) / 100,
		// Embed config doesn't expose platform_fee separately; the rates
		// returned here already include the platform layer baked in (see
		// AdminPricing in main-api). We therefore zero the platform_fee
		// fields so the React fee-calc helper doesn't double-count.
		platform_fee_percent: 0,
		platform_fee_fixed: 0,
	});
}

/**
 * Build a `getPlaidLinkToken` callback that calls
 * `POST /v1/embed/sessions` with `ach=true`. The session creation
 * endpoint returns the bank_link_token alongside the session id; we
 * stash the session id in a closure so the subsequent confirm call
 * can re-use it for idempotency.
 */
function buildGetPlaidLinkToken(
	backend: BackendClient,
	sessionRef: { id: string | null },
): (churchId: string) => Promise<{ link_token: string }> {
	return async () => {
		const session = await backend.createSession({ ach: true });
		sessionRef.id = session.session_id;
		const token = session.bank_link_token;
		if (!token) {
			throw new Error("ACH unavailable: no bank link token returned");
		}
		return { link_token: token };
	};
}

/**
 * Translate a `CreateDonationData` payload (the React lib's
 * standardized donation submission shape) into a confirm-session call
 * against the embed cohort.
 *
 * Payment-method translation is the most consequential mapping:
 * - card  → confirm with `{ type: "card", card_token: <Collect.js token> }`
 * - ach   → confirm with `{ type: "ach", bank_public_token, bank_account_id }`
 *
 * The React lib's `payment_token` field is overloaded — it's a string for
 * card (NMI Collect.js token) and undefined for ACH (which uses
 * `plaid_public_token` + `plaid_account_id` instead). We unpack both shapes
 * here to produce a typed `ConfirmPayment`.
 */
function buildOnCreateDonation(
	backend: BackendClient,
	config: EmbedConfig,
	sessionRef: { id: string | null },
	donorOverrides: { isAnonymous?: boolean } = {},
	turnstileSiteKey?: string | null,
): (data: CreateDonationData) => Promise<unknown> {
	return async (data) => {
		// 1. Reuse session if Plaid already opened one for ACH; otherwise
		//    create one fresh.
		if (!sessionRef.id) {
			const session = await backend.createSession({
				draft_amount_cents: Math.round((data.amount ?? 0) * 100),
			});
			sessionRef.id = session.session_id;
		}

		// 2. Build the donor block. Anonymous donors get a placeholder name
		//    and a null email; the embed API treats these the same as the
		//    public-donate path's anonymous flow.
		const isAnonymous =
			data.is_anonymous ?? donorOverrides.isAnonymous ?? false;
		const donorName = isAnonymous
			? "Anonymous Donor"
			: [data.donor_first_name ?? "", data.donor_last_name ?? ""]
					.filter(Boolean)
					.join(" ") || "Anonymous Donor";

		// 3. Allocations: cents on the wire. If no per-fund split was made,
		//    drop the whole amount on the default fund (or the first fund
		//    if no default exists).
		const totalCents = Math.round((data.amount ?? 0) * 100);
		const allocations: ConfirmAllocation[] = (
			data.allocations as FundAllocation[] | undefined
		)?.length
			? (data.allocations as FundAllocation[]).map((a) => ({
					fund_id: a.fund_id,
					amount_cents:
						a.allocation_type === "amount"
							? Math.round(a.value * 100)
							: Math.round((a.value / 100) * totalCents),
				}))
			: [
					{
						fund_id:
							config.funds.find((f) => f.is_default)?.id ??
							config.funds[0]?.id ??
							"",
						amount_cents: totalCents,
					},
				];

		// 4. Payment block. ACH path is identifiable by the presence of
		//    plaid_public_token in the payload; everything else goes
		//    through the card path with the Collect.js token.
		const paymentMethodType: PaymentMethodType =
			(data.payment_method_type as PaymentMethodType | undefined) === "ach"
				? "ach"
				: "card";

		let payment: ConfirmInput["payment"];
		if (paymentMethodType === "ach") {
			const plaidPublicToken =
				(data as { plaid_public_token?: string }).plaid_public_token ?? "";
			const plaidAccountId =
				(data as { plaid_account_id?: string }).plaid_account_id ?? "";
			if (!plaidPublicToken || !plaidAccountId) {
				throw new Error(
					"ACH confirm missing plaid_public_token / plaid_account_id",
				);
			}
			payment = {
				type: "ach",
				bank_public_token: plaidPublicToken,
				bank_account_id: plaidAccountId,
			};
		} else {
			const cardToken =
				typeof data.payment_token === "string" ? data.payment_token : "";
			if (!cardToken) {
				throw new Error("Card confirm missing tokenized payment_token");
			}
			const cardMeta = (
				data as {
					card_metadata?: {
						last4?: string;
						brand?: string;
						exp_month?: number;
						exp_year?: number;
					};
				}
			).card_metadata;
			payment = {
				type: "card",
				card_token: cardToken,
				...(cardMeta?.last4 &&
				cardMeta?.brand &&
				cardMeta?.exp_month &&
				cardMeta?.exp_year
					? {
							card_metadata: {
								last4: cardMeta.last4,
								brand: cardMeta.brand,
								exp_month: cardMeta.exp_month,
								exp_year: cardMeta.exp_year,
							},
						}
					: {}),
			};
		}

		// 5. Obtain a Turnstile token (fails open when unconfigured).
		const turnstileToken = await getTurnstileToken(
			turnstileSiteKey ?? undefined,
		).catch(() => undefined);

		// 6. Confirm the session.
		const confirmed = await backend.confirmSession(sessionRef.id, {
			donor: {
				name: donorName,
				// Pass undefined when anonymous so the API treats donor.email
				// as omitted (matches the optional EmailStr | None schema).
				email: isAnonymous ? undefined : (data.donor_email ?? undefined),
			},
			allocations,
			frequency: "one_time",
			cover_fees: data.donor_covered_fees ?? false,
			is_anonymous: isAnonymous,
			payment,
			...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
		});

		// Reset session ref so subsequent attempts (e.g. donor declines and
		// retries) get a fresh session — the embed API enforces one
		// confirm per session.
		sessionRef.id = null;
		return confirmed;
	};
}

/**
 * Build the recurring-donation callback. Same shape as
 * `buildOnCreateDonation` plus a `recurring_schedule` block in the
 * confirm payload. The React lib's `interval` field uses the same
 * lowercase tokens as the embed API's `frequency` enum (`weekly` /
 * `monthly` / `annual`); no rename needed.
 *
 * The first charge fires immediately at confirm time (the embed
 * sessions endpoint dispatches the initial sale and stores the
 * recurring schedule in the same transaction). Subsequent charges
 * happen in the recurring billing worker per the schedule.
 */
function buildOnCreateRecurringDonation(
	backend: BackendClient,
	config: EmbedConfig,
	sessionRef: { id: string | null },
	donorOverrides: { isAnonymous?: boolean } = {},
	turnstileSiteKey?: string | null,
): (data: CreateRecurringDonationData) => Promise<unknown> {
	return async (data) => {
		if (!sessionRef.id) {
			const session = await backend.createSession({
				draft_amount_cents: Math.round((data.amount ?? 0) * 100),
			});
			sessionRef.id = session.session_id;
		}
		const isAnonymous =
			data.is_anonymous ?? donorOverrides.isAnonymous ?? false;
		const donorName = isAnonymous
			? "Anonymous Donor"
			: [data.donor_first_name ?? "", data.donor_last_name ?? ""]
					.filter(Boolean)
					.join(" ") || "Anonymous Donor";

		const totalCents = Math.round((data.amount ?? 0) * 100);
		const allocations: ConfirmAllocation[] = (
			data.allocations as FundAllocation[] | undefined
		)?.length
			? (data.allocations as FundAllocation[]).map((a) => ({
					fund_id: a.fund_id,
					amount_cents:
						a.allocation_type === "amount"
							? Math.round(a.value * 100)
							: Math.round((a.value / 100) * totalCents),
				}))
			: [
					{
						fund_id:
							config.funds.find((f) => f.is_default)?.id ??
							config.funds[0]?.id ??
							"",
						amount_cents: totalCents,
					},
				];

		const paymentMethodType: PaymentMethodType =
			(data.payment_method_type as PaymentMethodType | undefined) === "ach"
				? "ach"
				: "card";

		let payment: ConfirmInput["payment"];
		if (paymentMethodType === "ach") {
			const plaidPublicToken =
				(data as { plaid_public_token?: string }).plaid_public_token ?? "";
			const plaidAccountId =
				(data as { plaid_account_id?: string }).plaid_account_id ?? "";
			if (!plaidPublicToken || !plaidAccountId) {
				throw new Error(
					"Recurring ACH confirm missing plaid_public_token / plaid_account_id",
				);
			}
			payment = {
				type: "ach",
				bank_public_token: plaidPublicToken,
				bank_account_id: plaidAccountId,
			};
		} else {
			const cardToken =
				typeof data.payment_token === "string" ? data.payment_token : "";
			if (!cardToken) {
				throw new Error(
					"Recurring card confirm missing tokenized payment_token",
				);
			}
			const cardMeta = (
				data as {
					card_metadata?: {
						last4?: string;
						brand?: string;
						exp_month?: number;
						exp_year?: number;
					};
				}
			).card_metadata;
			if (
				!cardMeta?.last4 ||
				!cardMeta?.brand ||
				!cardMeta?.exp_month ||
				!cardMeta?.exp_year
			) {
				throw new Error(
					"Recurring card confirm missing card_metadata (last4, brand, exp_month, exp_year). " +
						"Update @1st-flock/donations to v1.1.3+ to capture the Collect.js lookupData.",
				);
			}
			payment = {
				type: "card",
				card_token: cardToken,
				card_metadata: {
					last4: cardMeta.last4,
					brand: cardMeta.brand,
					exp_month: cardMeta.exp_month,
					exp_year: cardMeta.exp_year,
				},
			};
		}

		// Recurring interval: the React lib emits `interval` from
		// `frequencyToInterval()` as one of `"week" | "month" | "year"`.
		// The embed API expects `frequency` of `"weekly" | "monthly" | "annual"`.
		// Translate at the seam so neither side has to know about the other.
		const intervalMap: Record<string, "weekly" | "monthly" | "annual"> = {
			week: "weekly",
			weekly: "weekly",
			month: "monthly",
			monthly: "monthly",
			year: "annual",
			yearly: "annual",
			annual: "annual",
		};
		const rawInterval = (data.interval as string | undefined) ?? "month";
		const interval: "weekly" | "monthly" | "annual" =
			intervalMap[rawInterval] ?? "monthly";
		const startDate =
			(data.start_date as string | undefined) ??
			new Date().toISOString().slice(0, 10);

		// Recurring donations cannot be anonymous (no email = no vault key
		// to charge again next cycle). The DonationFlow UI hides the
		// recurring tabs when the anonymous toggle is on; this is a
		// defensive guard for any consumer that bypasses the UI.
		if (isAnonymous) {
			throw new Error(
				"Anonymous donations cannot be recurring. Provide donor.email or set frequency to one-time.",
			);
		}
		const turnstileToken = await getTurnstileToken(
			turnstileSiteKey ?? undefined,
		).catch(() => undefined);

		const confirmed = await backend.confirmSession(sessionRef.id, {
			donor: {
				name: donorName,
				email: data.donor_email ?? undefined,
			},
			allocations,
			frequency: interval,
			recurring_schedule: {
				interval,
				start_date: startDate,
			},
			cover_fees: data.donor_covered_fees ?? false,
			is_anonymous: false,
			payment,
			...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
		});

		sessionRef.id = null;
		return confirmed;
	};
}

// ---------------------------------------------------------------------------
// Mount / unmount
// ---------------------------------------------------------------------------

export interface MountOptions {
	/** DOM node to mount the React tree into. Light DOM. */
	container: HTMLElement;
	/** Backend client (already constructed by the Lit shell with the pk). */
	backend: BackendClient;
	/** Embed config from `/v1/embed/config`. */
	config: EmbedConfig;
	/** Resolved dark/light mode for this mount. */
	isDark: boolean;
	/** Optional return URL to navigate to on success (modal mode). */
	returnUrl?: string | null;
	/** Per-attribute overrides applied to DonationPageInfo. */
	pageInfoOverrides?: Partial<DonationPageInfo>;
	/**
	 * Customer-supplied brand color override (hex, e.g. "#16a34a").
	 * Wins over the church's API-supplied `theme.primary_color`. Falls
	 * back to the 1st Flock default when neither is set.
	 */
	brandColorOverride?: string | null;
	/**
	 * Customer-side fund-picker disable. When true, the fund picker is
	 * always hidden regardless of how many funds the org returned from
	 * `/v1/embed/config`. The backend will allocate every donation to
	 * the org's default fund. Useful for customers whose donor flow
	 * intentionally bypasses fund choice (e.g. a single-purpose
	 * landing page for a campaign).
	 *
	 * When false (default), the picker shows when the API returns >1
	 * fund and hides for single-fund orgs.
	 */
	disableFundPicker?: boolean;
	/**
	 * Cloudflare Turnstile site key for the invisible bot-protection
	 * widget. When provided, the SDK obtains a fresh challenge token on
	 * every confirm call and sends it to the backend. When omitted
	 * (local dev / unconfigured), the gate fails open — no widget is
	 * rendered and no token is sent.
	 */
	turnstileSiteKey?: string | null;
}

export interface MountedFlow {
	root: Root;
	/** Re-render with updated props (e.g. after attributeChangedCallback). */
	update: (next: Partial<MountOptions>) => void;
	/** Tear down the React tree. Must be called on disconnectedCallback. */
	unmount: () => void;
}

/**
 * Mount the React donation flow into `container`.
 *
 * Returns a handle that supports re-renders (when Lit attributes change)
 * and an `unmount()` for the disconnectedCallback path.
 *
 * One QueryClient per mount — keeps cache isolated so multiple
 * `<flock-donate>` instances on the same page don't share state.
 */
export function mountDonationFlow(opts: MountOptions): MountedFlow {
	let current: MountOptions = opts;
	const sessionRef: { id: string | null } = { id: null };
	const root = createRoot(opts.container);
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } },
	});

	function render() {
		const pageInfo = embedConfigToDonationPageInfo(
			current.config,
			current.pageInfoOverrides,
		);
		// Customer fund-picker disable: collapse the funds list to empty
		// so DonationFlow's `> 1` check fails and the picker hides.
		// Backend allocates to default fund automatically.
		if (current.disableFundPicker) {
			pageInfo.funds = [];
		}
		const wrapperClass = `flock-donate-root${current.isDark ? " dark" : ""}`;
		// Brand color resolution order:
		//   1. Customer-supplied `theme-color` attribute on <flock-donate>
		//   2. Church's API-supplied `theme.primary_color`
		//   3. 1st Flock default (sprout-500 green) — same as the public
		//      donate page's fallback.
		// The override targets Tailwind v4's `--color-*` token names AND
		// the `--primary` aliases the public donate page uses, so the
		// same set of components paint correctly under either token
		// system.
		const brandColor =
			current.brandColorOverride || pageInfo.primary_color || "#16a34a";
		const fg = contrastForeground(brandColor);
		const colorOverrides = {
			"--color-primary": brandColor,
			"--color-primary-foreground": fg,
			"--color-ring": brandColor,
			"--primary": brandColor,
			"--primary-foreground": fg,
			"--ring": brandColor,
		} as React.CSSProperties;
		root.render(
			<StrictMode>
				<QueryClientProvider client={queryClient}>
					<div
						className={wrapperClass}
						data-flock-sdk=""
						style={colorOverrides}
					>
						<div className="relative bg-background flex items-start justify-center px-4 py-8 sm:py-12 rounded-xl">
							<div className="w-full max-w-md rounded-xl border bg-card text-card-foreground shadow-sm">
								<div className="px-6 pt-6 pb-2 text-center">
									{pageInfo.logo_url && (
										<img
											src={pageInfo.logo_url}
											alt={`${pageInfo.church_name} logo`}
											className="h-16 w-auto mx-auto mb-3 object-contain"
										/>
									)}
									<h1 className="text-xl font-semibold">
										{pageInfo.church_name}
									</h1>
									<p className="text-sm text-muted-foreground mt-1">
										Make a donation
									</p>
								</div>
								<div className="p-6">
									<DonationProvider
										mode="guest"
										churchId={pageInfo.church_id}
										processorPublicKey={pageInfo.processor_public_key}
										getPlatformFees={buildGetPlatformFees(current.config)}
										getPlaidLinkToken={buildGetPlaidLinkToken(
											current.backend,
											sessionRef,
										)}
										onCreateDonation={buildOnCreateDonation(
											current.backend,
											current.config,
											sessionRef,
											{},
											current.turnstileSiteKey,
										)}
										onCreateRecurringDonation={buildOnCreateRecurringDonation(
											current.backend,
											current.config,
											sessionRef,
											{},
											current.turnstileSiteKey,
										)}
									>
										<DonationFlow
											donationPageInfo={pageInfo}
											returnUrl={current.returnUrl ?? null}
										/>
									</DonationProvider>
								</div>
							</div>
						</div>
					</div>
				</QueryClientProvider>
			</StrictMode>,
		);
	}

	function contrastForeground(hex: string): string {
		const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
		const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
		const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
		const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
		return luminance > 0.5 ? "#000000" : "#ffffff";
	}

	render();

	return {
		root,
		update(next) {
			current = { ...current, ...next };
			render();
		},
		unmount() {
			root.unmount();
		},
	};
}
