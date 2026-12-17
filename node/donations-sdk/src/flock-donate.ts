/**
 * `<flock-donate>` — the embeddable donation flow web component.
 *
 * v1.2.0 architecture (the SDK rewrite): this element is a thin Lit shell
 * around a React mount that renders the SAME `DonationFlow` component
 * from `@1st-flock/donations` that the public donate page
 * (`finance-app/src/features/public-donate/`) uses. Two surfaces, one
 * UI tree — visual + behavioral parity guaranteed by construction.
 *
 * Responsibilities:
 *   - Declare the 17 customer-facing HTML attributes
 *   - Validate the publishable key (shape + cross-environment match)
 *   - Build the BackendClient and fetch `/v1/embed/config` once
 *   - Inject the SDK's bundled Tailwind CSS into document.head once
 *   - Mount the React donation flow into the element's light DOM
 *   - Re-render on attribute changes; unmount on disconnect
 *
 * Why light DOM (not shadow): the React tree uses Tailwind utilities,
 * Plaid Link (which injects its iframe at document.body), and
 * radix-ui portals (Tooltip/Select/etc) that render to document.body.
 * Shadow DOM would force the customer page to either lose those
 * portals' styling (radix portals escape the shadow root) or accept
 * heavier integration (custom portalContainer per primitive). Light
 * DOM with a scoped wrapper class (`.flock-donate-root`) is the
 * simplest path to identical-to-public-page behavior.
 */

import { type PropertyValues, ReactiveElement } from "lit";
import { customElement, property } from "lit/decorators.js";

import { BackendClient, type EmbedConfig } from "./api/backend-client.js";
import {
	type MountedFlow,
	mountDonationFlow,
	resolveDarkMode,
	type ThemeMode,
} from "./react-mount.js";
import {
	assertKeyMatchesEmbedEnvironment,
	detectEmbedEnvironment,
	type EmbedEnvironment,
} from "./sdk-environment.js";
import { ensureStylesheetInjected } from "./styles-injector.js";

// ---------------------------------------------------------------------------
// Attribute converters
// ---------------------------------------------------------------------------

const PUBLISHABLE_KEY_PATTERN = /^pk_(live|test)_[A-Za-z0-9_-]+$/;

function isValidPublishableKey(key: string): boolean {
	return PUBLISHABLE_KEY_PATTERN.test(key);
}

/**
 * Boolean converter that accepts the spec-stated `"true"`/`"false"`
 * string literals in addition to the standard "presence-implies-true"
 * convention. Required because the spec says: 'or value `"false"` to
 * disable'.
 */
const looseBooleanConverter = {
	fromAttribute(value: string | null): boolean {
		if (value === null) return false;
		if (value === "false") return false;
		return true;
	},
	toAttribute(value: boolean): string | null {
		return value ? "" : null;
	},
};

const commaListConverter = {
	fromAttribute(value: string | null): string | null {
		return value;
	},
	toAttribute(value: string | null): string | null {
		return value;
	},
};

/**
 * The embed is one-time only: embed donors are guests, and a recurring
 * schedule created by a guest would belong to nobody (no way to view,
 * update a failing card on, or cancel it). The `frequency` /
 * `default-frequency` attributes are still ACCEPTED for back-compat with
 * pages written against v1, but every parsed value is hard-clamped to
 * `"one-time"` — recurring tokens (`weekly` / `monthly` / `annual`) are
 * never forwarded into the flow. The server independently rejects any
 * recurring confirm.
 */
const oneTimeClampConverter = {
	fromAttribute(_value: string | null): string {
		return "one-time";
	},
	toAttribute(value: string): string | null {
		return value;
	},
};

// ---------------------------------------------------------------------------
// API base URL safety
// ---------------------------------------------------------------------------

const PROD_API_BASE_URL = "https://api.1stflock.com";

/**
 * Where this bundle was loaded from, read once while it was being evaluated
 * (when `document.currentScript` is still the bundle's own tag for a classic
 * script). Used when detection at connect time finds nothing.
 */
const BUNDLE_ENVIRONMENT: EmbedEnvironment =
	typeof document === "undefined" ? "unknown" : detectEmbedEnvironment();

/**
 * Decide whether overriding `apiBaseUrl` from JS is allowed for this
 * page. Customers MUST default to PROD; only allow non-prod URLs when
 * the host page is clearly a development host.
 *
 * Allowed hosts for override:
 *   - localhost (any port)
 *   - 127.0.0.1
 *   - *.localhost
 *   - *.dev.* (e.g. payments.dev.1stflock.com, app.dev.foo.com)
 *
 * Anything else (including production customer sites) silently
 * discards the override and falls back to PROD. We log a console
 * warning so a developer testing in prod can see what happened.
 */
function isDevOverrideAllowed(): boolean {
	if (typeof window === "undefined") return false;
	const host = window.location.hostname;
	if (host === "localhost" || host === "127.0.0.1") return true;
	if (host.endsWith(".localhost")) return true;
	if (/(^|\.)dev\./.test(host)) return true;
	return false;
}

// ---------------------------------------------------------------------------
// Element
// ---------------------------------------------------------------------------

/**
 * The `<flock-donate>` web component. All 17 customer-facing
 * attributes plus the React-mount lifecycle.
 *
 * Extends `ReactiveElement` (Lit's lower-level base class) rather than
 * `LitElement`. The shell manages its DOM imperatively in
 * `_renderLoadingPlaceholder`, `_renderErrorPlaceholder`, and
 * `_loadConfigAndMount` — calling `this.replaceChildren()` inside the
 * light-DOM host. `LitElement` would also try to render via lit-html
 * into the same host; its marker comment nodes would then be ejected
 * by our `replaceChildren` call, and any subsequent attribute change
 * would crash with "ChildPart has no parentNode". `ReactiveElement`
 * gives us reactive properties + `update()` / `updated()` lifecycle
 * without the lit-html plumbing, so attribute-driven re-renders
 * (theme, themeColor, funds, publishableKey) work the way `updated()`
 * documents.
 */
@customElement("flock-donate")
export class FlockDonate extends ReactiveElement {
	// --- 1. publishable-key (required) ----------------------------------
	@property({ attribute: "publishable-key", reflect: true })
	publishableKey = "";

	// --- 2. mode --------------------------------------------------------
	@property({ reflect: true })
	mode: "inline" | "modal" | "drawer" = "inline";

	// --- 3. trigger-label ----------------------------------------------
	@property({ attribute: "trigger-label" })
	triggerLabel = "Give";

	// --- 4. funds (comma list of fund IDs to restrict) -----------------
	@property({ attribute: "funds", converter: commaListConverter })
	funds: string | null = null;

	// --- 5. default-fund -----------------------------------------------
	@property({ attribute: "default-fund" })
	defaultFund: string | null = null;

	// --- 6. frequency ---------------------------------------------------
	// One-time only. Accepted for back-compat (v1 pages passed a comma
	// list like "one-time,monthly") but any supplied value is clamped to
	// "one-time" — see `oneTimeClampConverter`.
	@property({ attribute: "frequency", converter: oneTimeClampConverter })
	frequency = "one-time";

	// --- 7. default-frequency -------------------------------------------
	// One-time only. Accepted for back-compat; any supplied value is
	// clamped to "one-time" — see `oneTimeClampConverter`.
	@property({
		attribute: "default-frequency",
		converter: oneTimeClampConverter,
	})
	defaultFrequency = "one-time";

	// --- 8. cover-fees (boolean) ---------------------------------------
	@property({
		attribute: "cover-fees",
		converter: looseBooleanConverter,
		reflect: false,
	})
	coverFees = true;

	// --- 9. recurring (boolean) ----------------------------------------
	// DEPRECATED / IGNORED. The embed is one-time only; this attribute is
	// still parsed for back-compat but is never consumed and can NOT
	// re-enable recurring giving.
	@property({
		attribute: "recurring",
		converter: looseBooleanConverter,
		reflect: false,
	})
	recurring = true;

	// --- 10. theme: light | dark | auto --------------------------------
	@property({ reflect: true })
	theme: ThemeMode = "auto";

	// --- 11. success-mode ---------------------------------------------
	@property({ attribute: "success-mode", reflect: true })
	successMode: "inline" | "redirect" | "callback" = "inline";

	// --- 12. success-url ----------------------------------------------
	@property({ attribute: "success-url" })
	successUrl: string | null = null;

	// --- 13. suggested-amounts (comma list of integers) ---------------
	@property({ attribute: "suggested-amounts", converter: commaListConverter })
	suggestedAmounts: string | null = null;

	// --- 14. min-amount -----------------------------------------------
	@property({ attribute: "min-amount", type: Number })
	minAmount = 1;

	// --- 15. max-amount -----------------------------------------------
	@property({ attribute: "max-amount", type: Number })
	maxAmount: number | null = null;

	// --- 15b. amount (explicit pre-fill; falls back to the ?amount= query
	// param so text-to-pay / branded links can seed the amount) -----------
	@property({ attribute: "amount", type: Number })
	amount: number | null = null;

	// --- 16. language -------------------------------------------------
	@property()
	language = "en";

	// --- 17. data-no-analytics (boolean) ------------------------------
	@property({
		attribute: "data-no-analytics",
		converter: looseBooleanConverter,
		reflect: false,
	})
	dataNoAnalytics = false;

	// --- 18. theme-color — overrides the brand color used by the form
	// (Pay button, accents, focus rings). Falls back to the church's
	// `theme.primary_color` from `/v1/embed/config` when omitted, then
	// to the 1st Flock default (sprout-500 #16a34a).
	@property({ attribute: "theme-color" })
	themeColor: string | null = null;

	// --- internal state ------------------------------------------------

	/**
	 * Optional override for the API base URL. Only honored when the host
	 * page is a development host (see `isDevOverrideAllowed`). Customer
	 * production deployments cannot redirect to dev — the override is
	 * silently ignored and we log a warning to DevTools.
	 *
	 * Available as an HTML attribute (`api-base-url`) so the override
	 * is known at parse time AND as a JS property for programmatic
	 * setup. The attribute form is necessary because the element starts
	 * fetching `/v1/embed/config` in `connectedCallback()` — if you
	 * only set the property after `customElements.whenDefined`, the
	 * first request goes out against the default (prod) URL before
	 * the override lands.
	 */
	@property({ attribute: "api-base-url" })
	apiBaseUrl: string | undefined;

	private _sdkEnvironment: EmbedEnvironment = "unknown";
	private _backendClient: BackendClient | null = null;
	private _embedConfig: EmbedConfig | null = null;
	private _mounted: MountedFlow | null = null;
	private _initInFlight: Promise<void> | null = null;
	/**
	 * Which key and API host the load in flight is for, and its generation.
	 * A load superseded by a newer key or host is discarded when it returns,
	 * success or failure, so the form never mounts for a key the element no
	 * longer has.
	 */
	private _initFor = "";
	private _initGen = 0;
	/**
	 * Latches true after the first `updated()` pass runs validation +
	 * mount. Needed because `changed.has("publishableKey")` is false on
	 * the first update when no `publishable-key` attribute was supplied
	 * (the property never transitioned, so Lit doesn't list it as
	 * changed). The flag guarantees the missing-key warning still fires
	 * on first render in that case.
	 */
	private _initialUpdateRan = false;

	/**
	 * Light DOM: ReactiveElement's default `createRenderRoot` would
	 * `attachShadow()` and return the shadow root. We override to return
	 * the host element so React + Tailwind utilities + radix portals +
	 * Plaid Link all work naturally without shadow-DOM workarounds.
	 */
	override createRenderRoot(): HTMLElement {
		return this;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		// Detect the CDN-load environment synchronously so callers that
		// inspect `el.sdkEnvironment` immediately after mounting (e.g.
		// the React wrapper's tests) see the right value without waiting
		// on Lit's update cycle. The script URL doesn't change at
		// runtime, so detecting once here is sufficient.
		//
		// Key validation + initial mount intentionally do NOT run here.
		// Framework wrappers (React, Vue, Svelte) commonly set the
		// `publishable-key` attribute via a ref/onMount callback that
		// fires AFTER `connectedCallback` — validating in
		// `connectedCallback` would surface a misleading "key required"
		// warning on every initial render. Both run in `updated()`
		// instead, by which time any wrapper has had a chance to apply
		// its attributes.
		// Detected again on every connect (a re-attached element may be on a
		// page whose script tags changed), falling back to what was seen when
		// the bundle itself was evaluated.
		const env = detectEmbedEnvironment();
		this._sdkEnvironment = env !== "unknown" ? env : BUNDLE_ENVIRONMENT;
	}

	override disconnectedCallback(): void {
		if (this._mounted) {
			this._mounted.unmount();
			this._mounted = null;
		}
		super.disconnectedCallback();
	}

	override updated(changed: PropertyValues): void {
		super.updated(changed);
		const keyOrBaseUrlChanged =
			changed.has("publishableKey") || changed.has("apiBaseUrl");
		// First-update OR a key/base-url change ⇒ validate and (re)mount.
		// The `_initialUpdateRan` latch guarantees we run validation at
		// least once even when no `publishable-key` was ever supplied
		// (Lit only lists properties in `changed` when they transition
		// between values).
		if (!this._initialUpdateRan || keyOrBaseUrlChanged) {
			this._initialUpdateRan = true;
			this._validatePublishableKey();
			if (this._mounted) {
				this._mounted.unmount();
				this._mounted = null;
			}
			this._initBackendAndMount();
			return;
		}
		// Theme change ⇒ recompute isDark and update the React tree.
		if (changed.has("theme") && this._mounted) {
			this._mounted.update({ isDark: resolveDarkMode(this.theme) });
		}
		// Amount bounds change ⇒ push to the React tree.
		if (
			(changed.has("minAmount") || changed.has("maxAmount")) &&
			this._mounted
		) {
			this._mounted.update({
				minAmount: this.minAmount,
				maxAmount: this.maxAmount,
			});
		}
		// Brand color change ⇒ push to the React tree.
		if (changed.has("themeColor") && this._mounted) {
			this._mounted.update({ brandColorOverride: this.themeColor ?? null });
		}
		// Fund-picker disable change ⇒ push to the React tree.
		if (changed.has("funds") && this._mounted) {
			this._mounted.update({ disableFundPicker: this.funds === "" });
		}
	}

	// ---- Init lifecycle ------------------------------------------------

	/**
	 * Validate the publishable key against the resolved SDK environment.
	 * Runs from `updated()` (never `connectedCallback`) so that framework
	 * wrappers which set the attribute via a ref callback don't trip a
	 * spurious "key required" warning. `_sdkEnvironment` is populated
	 * earlier in `connectedCallback`, so we don't re-detect here.
	 */
	private _validatePublishableKey(): void {
		const key = this.publishableKey;
		if (!key) {
			console.error("<flock-donate>: 'publishable-key' attribute is required.");
			return;
		}
		if (!isValidPublishableKey(key)) {
			console.error(
				`<flock-donate>: 'publishable-key' attribute is not a valid pk_(live|test)_… key. Got: ${key}`,
			);
			return;
		}
		const mismatch = this._keyEnvironmentMismatch();
		if (mismatch) console.error(mismatch);
	}

	private _supersedeInFlightLoad(): void {
		++this._initGen;
		this._initFor = "";
		this._initInFlight = null;
		this._backendClient = null;
	}

	/** The key/host mismatch message, or null when they are paired. */
	private _keyEnvironmentMismatch(): string | null {
		try {
			assertKeyMatchesEmbedEnvironment(
				this._sdkEnvironment,
				this.publishableKey,
			);
			return null;
		} catch (err) {
			return err instanceof Error ? err.message : String(err);
		}
	}

	/**
	 * Resolve the API base URL with prod-safety enforcement. Customers
	 * deployed to production cannot accidentally point the SDK at our
	 * dev API.
	 */
	private _resolveApiBaseUrl(): string {
		if (!this.apiBaseUrl) return PROD_API_BASE_URL;
		if (isDevOverrideAllowed()) return this.apiBaseUrl;
		console.warn(
			`<flock-donate>: apiBaseUrl override (${this.apiBaseUrl}) ignored on production host; using https://api.1stflock.com.`,
		);
		return PROD_API_BASE_URL;
	}

	private _initBackendAndMount(): void {
		// Any key change supersedes a load already in flight, including a
		// change to a key that is then refused: the earlier load must not
		// mount the form after this one was rejected.
		if (!isValidPublishableKey(this.publishableKey)) {
			this._supersedeInFlightLoad();
			return;
		}
		// A live key on the sandbox host, or a test key on the live host, is
		// refused: the form does not mount, so a mismatched copy-paste never
		// runs in the wrong environment.
		const mismatch = this._keyEnvironmentMismatch();
		if (mismatch) {
			this._supersedeInFlightLoad();
			this._renderErrorPlaceholder(mismatch);
			return;
		}
		const baseUrl = this._resolveApiBaseUrl();
		const initFor = `${this.publishableKey} ${baseUrl}`;
		// Coalesce concurrent init runs for the same key and host (e.g. an
		// attribute change fires connectedCallback then immediately
		// updated()). A different key or host supersedes the load in flight:
		// a page or framework wrapper that sets them again before the first
		// config returns must get the form for what it set last.
		if (this._initInFlight && this._initFor === initFor) return;
		const gen = ++this._initGen;
		this._initFor = initFor;
		const backend = new BackendClient({
			publishableKey: this.publishableKey,
			baseUrl,
		});
		this._backendClient = backend;
		// Pass `backend` explicitly so `_loadConfigAndMount` doesn't have
		// to reach into `this._backendClient` and assert non-null — the
		// caller already proved it's non-null by constructing it.
		this._initInFlight = this._loadConfigAndMount(backend, gen).finally(() => {
			if (this._initGen === gen) this._initInFlight = null;
		});
	}

	private async _loadConfigAndMount(
		backend: BackendClient,
		gen: number,
	): Promise<void> {
		// Inject the bundled Tailwind CSS into document.head exactly once
		// per page. Cheap, idempotent, no-op on subsequent mounts.
		ensureStylesheetInjected();

		// Render an immediate "loading" placeholder so the donor sees
		// SOMETHING while we fetch /v1/embed/config. Plain DOM, no React.
		this._renderLoadingPlaceholder();

		let config: EmbedConfig;
		try {
			config = await backend.getConfig();
		} catch (err) {
			// A superseded load's failure is not this element's state.
			if (gen !== this._initGen) return;
			this._renderErrorPlaceholder(
				err instanceof Error ? err.message : String(err),
			);
			return;
		}
		// Superseded while it loaded: the newer load mounts.
		if (gen !== this._initGen) return;
		this._embedConfig = config;

		// Light DOM: the host element IS the container. Empty it first so
		// the loading placeholder is replaced cleanly.
		this.replaceChildren();
		const container = document.createElement("div");
		container.className = "flock-donate-mount";
		this.appendChild(container);

		this._mounted = mountDonationFlow({
			container,
			backend,
			config: this._embedConfig,
			isDark: resolveDarkMode(this.theme),
			returnUrl: this.successUrl,
			brandColorOverride: this.themeColor ?? null,
			// `funds=""` on the HTML element means "customer disables
			// fund picking even if the org has multiple funds." The
			// existing `funds` attribute (per spec) accepts:
			//   - absent (null)  → use API default behavior (show if >1)
			//   - "" (empty)     → explicit disable
			//   - "a,b,c"        → restrict to listed fund IDs
			// For now we only honor the disable case; restriction by
			// fund-id list is a future enhancement.
			disableFundPicker: this.funds === "",
			initialAmount: this._resolveInitialAmount(),
			minAmount: this.minAmount,
			maxAmount: this.maxAmount,
		});
	}

	/**
	 * Resolve the pre-fill amount (dollars): the explicit `amount` attribute
	 * wins; otherwise read `?amount=` off the page URL so text-to-pay / branded
	 * links seed the amount. Returns `undefined` for a missing / non-positive /
	 * unparseable value.
	 */
	private _resolveInitialAmount(): number | undefined {
		const fromAttr = this.amount;
		if (
			typeof fromAttr === "number" &&
			Number.isFinite(fromAttr) &&
			fromAttr > 0
		) {
			return fromAttr;
		}
		try {
			const raw = new URLSearchParams(window.location.search).get("amount");
			if (!raw) return undefined;
			const parsed = Number.parseFloat(raw);
			return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
		} catch {
			return undefined;
		}
	}

	private _renderLoadingPlaceholder(): void {
		this.replaceChildren();
		const div = document.createElement("div");
		div.className = "flock-donate-loading";
		div.style.cssText =
			"padding:24px;text-align:center;color:#64748b;font-family:system-ui,sans-serif;";
		div.textContent = "Loading donation form…";
		this.appendChild(div);
	}

	private _renderErrorPlaceholder(message: string): void {
		this.replaceChildren();
		const div = document.createElement("div");
		div.className = "flock-donate-error";
		div.style.cssText =
			"padding:16px;border:1px solid #fecaca;border-radius:8px;background:#fef2f2;color:#991b1b;font-family:system-ui,sans-serif;font-size:14px;";
		div.textContent = `Donation form unavailable: ${message}`;
		this.appendChild(div);
	}

	// ---- Test-facing API (intentionally minimal) -----------------------

	get sdkEnvironment(): EmbedEnvironment {
		return this._sdkEnvironment;
	}

	get backendClient(): BackendClient | null {
		return this._backendClient;
	}

	get embedConfig(): EmbedConfig | null {
		return this._embedConfig;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-donate": FlockDonate;
	}
}
