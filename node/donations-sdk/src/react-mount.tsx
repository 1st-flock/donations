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
	DonationFlow,
	type DonationPageInfo,
	DonationProvider,
	type FundAllocation,
	type PaymentMethodType,
	type PlatformFees,
} from "@1st-flock/donations";
import type { TokenizeResult } from "@1st-flock/payments";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type {
	BackendClient,
	ConfirmAllocation,
	ConfirmInput,
	EmbedConfig,
} from "./api/backend-client.js";
import { processorSdkFrom } from "./processor-sdk.js";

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
		// Embed donors are guests; a recurring schedule created here would
		// belong to nobody (no way to view it, update a failing card on it,
		// or cancel it). The embed is one-time only by design; the server
		// rejects recurring confirms independently.
		allow_recurring_donations: false,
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
		// The 1st Flock platform fee, sourced from the embed config (which
		// now exposes it). Folding it into the cover-fees gross-up makes the
		// embed show AND charge the same total as the donate modal +
		// /calculate-fees preview (the server confirm applies the identical
		// platform-fee gross-up). Decimal fraction -> PERCENT for the helper.
		platform_fee_percent: Number(config.rates.platform_fee_pct ?? 0) * 100,
		platform_fee_fixed: (config.rates.platform_fee_fixed_cents ?? 0) / 100,
	});
}

/**
 * Build the server-authoritative fee-preview callback the DonationFlow uses.
 * Calls the LIVE, uncached /v1/embed/calculate-fees so the displayed total is
 * the exact cent the server charges for this merchant's current rate — the
 * fee UI does no client-side gross-up. This supersedes the config-rates path
 * above (which is cached and would go stale on a merchant rate change).
 */
function buildGetFeePreview(backend: BackendClient): (
	amountDollars: number,
	coverFees: boolean,
) => Promise<{
	card: { grossCents: number; feeCents: number; netCents: number };
	ach: { grossCents: number; feeCents: number; netCents: number };
}> {
	return async (amountDollars, coverFees) => {
		const amountCents = Math.round(amountDollars * 100);
		const res = await backend.calculateFees(amountCents, coverFees);
		const map = (b: {
			gross_cents: number;
			fee_cents: number;
			net_cents: number;
		}) => ({
			grossCents: b.gross_cents,
			feeCents: b.fee_cents,
			netCents: b.net_cents,
		});
		return { card: map(res.card), ach: map(res.ach) };
	};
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
 * - card  → confirm with `{ type: "card", card_token: <stored PM id> }`
 * - ach   → confirm with `{ type: "ach", bank_public_token, bank_account_id }`
 *
 * The React lib (v2) emits a structured `payment_tokenize_result`
 * (`TokenizeResult`) for card — the processor payment-method id, the
 * owning customer id, and masked last4/brand. ACH instead carries
 * `plaid_public_token` + `plaid_account_id`. We unpack both shapes here to
 * produce a typed `ConfirmPayment`.
 */
export function buildOnCreateDonation(
	backend: BackendClient,
	config: EmbedConfig,
	sessionRef: { id: string | null },
	donorOverrides: { isAnonymous?: boolean } = {},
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
		//    through the card path with the processor-tokenized payment method.
		const paymentMethodType: PaymentMethodType =
			(data.payment_method_type as PaymentMethodType | undefined) === "ach"
				? "ach"
				: "card";

		let payment: ConfirmInput["payment"];
		if (paymentMethodType === "ach") {
			// Manual ACH (donor typed routing/account) is identifiable by the
			// presence of ``manual_ach``; otherwise the ACH came from Plaid.
			const manualAch = (
				data as {
					manual_ach?: {
						holder_name: string;
						routing_number: string;
						account_number: string;
						account_type: "checking" | "savings";
						holder_type: "personal" | "business";
					};
				}
			).manual_ach;
			if (manualAch) {
				payment = { type: "ach", manual: manualAch };
			} else {
				const plaidPublicToken =
					(data as { plaid_public_token?: string }).plaid_public_token ?? "";
				const plaidAccountId =
					(data as { plaid_account_id?: string }).plaid_account_id ?? "";
				if (!plaidPublicToken || !plaidAccountId) {
					throw new Error(
						"ACH confirm missing plaid_public_token / plaid_account_id or manual_ach",
					);
				}
				payment = {
					type: "ach",
					bank_public_token: plaidPublicToken,
					bank_account_id: plaidAccountId,
				};
			}
		} else {
			const tr = (data as { payment_tokenize_result?: TokenizeResult })
				.payment_tokenize_result;
			if (!tr?.id) {
				throw new Error("Card confirm missing tokenized payment method");
			}
			payment = {
				type: "card",
				card_token: tr.id,
				processor_customer_id: tr.customer_id,
				// The processor's browser token exposes last4 + brand but NOT expiry;
				// the server recovers exp from the stored payment method.
				...(tr.card_last_four && tr.card_brand
					? {
							card_metadata: {
								last4: tr.card_last_four,
								brand: tr.card_brand,
							},
						}
					: {}),
			};
		}

		// 5. Confirm the session.
		const confirmed = await backend.confirmSession(sessionRef.id, {
			donor: {
				name: donorName,
				// The names apart: a live-stream gift shown with its giver's name is
				// built from them, by the rule the form's preview shows.
				...(isAnonymous
					? {}
					: {
							...(data.donor_first_name
								? { first_name: data.donor_first_name }
								: {}),
							...(data.donor_last_name
								? { last_name: data.donor_last_name }
								: {}),
						}),
				// Pass undefined when anonymous so the API treats donor.email
				// as omitted (matches the optional EmailStr | None schema).
				email: isAnonymous ? undefined : (data.donor_email ?? undefined),
			},
			allocations,
			frequency: "one_time",
			cover_fees: data.donor_covered_fees ?? false,
			is_anonymous: isAnonymous,
			// With the name the form previewed: the server names the gift only
			// with exactly this, so the screen shows what the donor agreed to.
			...(data.show_name_on_screen === true &&
			!isAnonymous &&
			typeof data.shown_name === "string"
				? { show_name_on_screen: true, shown_name: data.shown_name }
				: {}),
			payment,
		});

		// Reset session ref so subsequent attempts (e.g. donor declines and
		// retries) get a fresh session — the embed API enforces one
		// confirm per session.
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
	 * Pre-fill the donation amount in dollars. Carried by text-to-pay / branded
	 * links as the `?amount=` query param (or the `amount` attribute); threaded
	 * into the shared DonationFlow's `initialAmount`.
	 */
	initialAmount?: number;
	/**
	 * The `min-amount` / `max-amount` attributes, in dollars. The form will
	 * not proceed below the minimum or above the maximum. A minimum under $1
	 * (the platform floor) is raised to $1; a maximum that is not above the
	 * minimum is ignored.
	 */
	minAmount?: number | null;
	maxAmount?: number | null;
	/**
	 * `card` (default): the form on a card with the church's logo and name,
	 * for a church's own page. `panel`: the give frame inside the live-stream
	 * player -- the form edge to edge in the player's panel, the church's
	 * name only, and no platform colour (a church without its own colour
	 * gets a neutral one).
	 */
	variant?: "card" | "panel";
	/** Called once a gift has gone through (after the confirm succeeds). Nothing about the donor. */
	onDone?: () => void;
	/** Called when the donor cancels, or closes the thank-you. */
	onClose?: () => void;
}

/**
 * reCAPTCHA's notice, for a page that hides its badge. Google allows hiding
 * the badge when the reCAPTCHA branding is visible in the user flow, with the
 * text "This site is protected by reCAPTCHA."
 * (developers.google.com/recaptcha/docs/faq, "I'd like to hide the reCAPTCHA
 * badge. What is allowed?", checked 2026-10-03); this is Google's longer,
 * long-standing wording, with its Privacy Policy and Terms of Service linked.
 * The card processor's library runs reCAPTCHA before it tokenises a card; in
 * the give frame its floating badge covered the Pay button, so the frame
 * hides the badge (styles.entry.css, `.flock-give-frame`) and says this under
 * the form instead. The only links in the give frame: these two, in a new tab.
 */
function RecaptchaNotice() {
	const link = "underline underline-offset-2 hover:text-foreground";
	return (
		<p
			data-recaptcha-notice=""
			className="mt-4 text-xs leading-relaxed text-muted-foreground"
		>
			This site is protected by reCAPTCHA and the Google{" "}
			<a
				href="https://policies.google.com/privacy"
				target="_blank"
				rel="noopener noreferrer"
				className={link}
			>
				Privacy Policy
			</a>{" "}
			and{" "}
			<a
				href="https://policies.google.com/terms"
				target="_blank"
				rel="noopener noreferrer"
				className={link}
			>
				Terms of Service
			</a>{" "}
			apply.
		</p>
	);
}

/** The brand colour a `card` form uses when the church has none of its own. */
const CARD_DEFAULT_COLOR = "#16a34a";
/** A `panel` form's colour when the church has none: neutral, nobody's brand. */
const PANEL_DEFAULT_COLOR = "#2563eb";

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
/**
 * The amount bounds the form enforces, from the element's attributes.
 * Never below the $1 platform floor; a maximum must exceed the minimum.
 */
export function amountLimits(
	min: number | null | undefined,
	max: number | null | undefined,
): { min: number; max: number | null } {
	const lo =
		typeof min === "number" && Number.isFinite(min) && min > 1 ? min : 1;
	const hi =
		typeof max === "number" && Number.isFinite(max) && max > lo ? max : null;
	return { min: lo, max: hi };
}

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
		const limits = amountLimits(current.minAmount, current.maxAmount);
		pageInfo.minimum_donation = limits.min;
		pageInfo.maximum_donation = limits.max;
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
		const panel = current.variant === "panel";
		const brandColor =
			current.brandColorOverride ||
			pageInfo.primary_color ||
			(panel ? PANEL_DEFAULT_COLOR : CARD_DEFAULT_COLOR);
		const fg = contrastForeground(brandColor);
		const colorOverrides = {
			"--color-primary": brandColor,
			"--color-primary-foreground": fg,
			"--color-ring": brandColor,
			"--primary": brandColor,
			"--primary-foreground": fg,
			"--ring": brandColor,
		} as React.CSSProperties;
		const onCreateDonation = buildOnCreateDonation(
			current.backend,
			current.config,
			sessionRef,
		);
		const processorSdk = processorSdkFrom(current.config);
		const provider = (
			<DonationProvider
				mode="guest"
				churchId={pageInfo.church_id}
				processorPublicKey={pageInfo.processor_public_key}
				{...(processorSdk ? { processorSdk } : {})}
				getPlatformFees={buildGetPlatformFees(current.config)}
				getFeePreview={buildGetFeePreview(current.backend)}
				getPlaidLinkToken={buildGetPlaidLinkToken(current.backend, sessionRef)}
				onCreateDonation={async (data) => {
					const confirmed = await onCreateDonation(data);
					current.onDone?.();
					return confirmed;
				}}
			>
				<DonationFlow
					donationPageInfo={pageInfo}
					returnUrl={current.returnUrl ?? null}
					initialAmount={current.initialAmount}
					liveStream={current.config.live_stream?.name_on_screen === true}
					layout={current.variant === "panel" ? "panel" : "page"}
					{...(current.onClose
						? { onCancel: current.onClose, onComplete: current.onClose }
						: {})}
				/>
			</DonationProvider>
		);
		if (panel) {
			root.render(
				<StrictMode>
					<QueryClientProvider client={queryClient}>
						<div
							className={wrapperClass}
							data-flock-sdk=""
							data-variant="panel"
							style={{ ...colorOverrides, borderRadius: 0 }}
						>
							<div className="min-h-full bg-background px-4 pt-3 pb-6">
								<p className="mb-3 text-sm font-semibold text-foreground">
									{pageInfo.church_name}
								</p>
								{provider}
								{pageInfo.accept_card !== false ? <RecaptchaNotice /> : null}
							</div>
						</div>
					</QueryClientProvider>
				</StrictMode>,
			);
			return;
		}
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
								<div className="p-6">{provider}</div>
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
