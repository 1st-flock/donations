/**
 * `<flock-donate>` — the embeddable donation flow web component.
 *
 * This file is the public-facing orchestrator. It owns:
 *   - the 17 spec-defined attributes (Plan 4B sub-task B1)
 *   - publishable-key shape validation
 *   - render-mode dispatch (inline / modal / drawer)
 *   - theme application (4-layer resolver injects inline custom-property
 *     values into the shadow root)
 *   - portal lifecycle for modal/drawer (mounted into document.body)
 *
 * The donor flow steps themselves live elsewhere (Plan 4C). For 4B the
 * render area is a placeholder slot the host can fill during development.
 *
 * NOTE on attribute conventions: per the Lit docs, all *kebab-case* DOM
 * attributes are mapped to *camelCase* properties via the `attribute`
 * option on `@property`. Boolean attributes use `type: Boolean` plus
 * `reflect: true`; comma-list attributes use a custom converter so a host
 * can `el.funds = ['general', 'building']` and read the round-tripped
 * `funds="general,building"` back from the DOM.
 */

import { LitElement, type PropertyValues, css, html } from "lit";
import { customElement, property, query } from "lit/decorators.js";

import { BackendClient, type EmbedConfig } from "./api/backend-client.js";
import {
	trustFooterStyles,
	trustFooterTemplate,
} from "./branding/trust-footer.js";
import {
	type DonationFlowConfig,
	type FlockFund,
	createDefaultConfig,
} from "./contexts/config-context.js";
import type { FlockDonateConfigHost } from "./contexts/config-host.js";
import {
	type DonationFrequency,
	type FlockDonationProvider,
	isValidPublishableKey,
} from "./contexts/donation-context.js";
import { emitDonationEvent } from "./events.js";
import { renderDrawer } from "./render-modes/drawer.js";
import { renderInline } from "./render-modes/inline.js";
import { renderModal } from "./render-modes/modal.js";
import type { FlockDonatePortal, PortalKind } from "./render-modes/portal.js";
import {
	type EmbedEnvironment,
	assertKeyMatchesEmbedEnvironment,
	detectEmbedEnvironment,
} from "./sdk-environment.js";
import type { FlockStepConfirmation } from "./steps/confirmation-step.js";
import type { FlockStepPayment } from "./steps/payment-step.js";
import type { FlockStepRouter } from "./steps/step-router.js";
import {
	type PresetName,
	resolveTheme,
	tokensToCssRule,
} from "./theme/theme-resolver.js";

// Side-effect imports: register custom elements at module load.
import "./contexts/config-host.js";
import "./contexts/donation-context.js";
import "./render-modes/portal.js";
import "./steps/amount-step.js";
import "./steps/confirmation-step.js";
import "./steps/cover-fees-step.js";
import "./steps/donor-info-step.js";
import "./steps/frequency-step.js";
import "./steps/fund-step.js";
import "./steps/payment-step.js";
import "./steps/recurring-schedule-step.js";
import "./steps/step-router.js";
import "./steps/success-step.js";

// ---------------------------------------------------------------------------
// Attribute converters
// ---------------------------------------------------------------------------

/**
 * Bidirectional converter for comma-separated string attributes.
 * `null` round-trips to "no attribute" rather than the literal string
 * `"null"`. An empty attribute (`funds=""`) round-trips to `""` so the
 * caller can distinguish "explicitly empty" (hide picker) from "absent"
 * (use org default).
 */
const commaListConverter = {
	fromAttribute(value: string | null): string | null {
		return value;
	},
	toAttribute(value: string | null): string | null {
		return value;
	},
};

/**
 * Boolean converter that accepts the spec-stated `"true" / "false"` string
 * literals in addition to the standard "presence-implies-true" convention.
 * Required because the spec says: 'or value `"false"` to disable'.
 */
const looseBooleanConverter = {
	fromAttribute(value: string | null): boolean {
		if (value === null) return false; // attribute absent
		if (value === "false") return false; // explicit "false"
		return true; // attribute present (including empty string and "true")
	},
	toAttribute(value: boolean): string | null {
		return value ? "" : null;
	},
};

// ---------------------------------------------------------------------------
// Element
// ---------------------------------------------------------------------------

/**
 * The element class. All 17 attributes are declared as Lit reactive
 * properties so changing them at runtime triggers a re-render.
 */
@customElement("flock-donate")
export class FlockDonate extends LitElement {
	// --- 1. publishable-key (required) ----------------------------------
	@property({ attribute: "publishable-key", reflect: true })
	publishableKey = "";

	// --- 2. mode --------------------------------------------------------
	@property({ reflect: true })
	mode: "inline" | "modal" | "drawer" = "inline";

	// --- 3. trigger-label ----------------------------------------------
	@property({ attribute: "trigger-label" })
	triggerLabel = "Give";

	// --- 4. funds (comma list) -----------------------------------------
	@property({ attribute: "funds", converter: commaListConverter })
	funds: string | null = null;

	// --- 5. default-fund -----------------------------------------------
	@property({ attribute: "default-fund" })
	defaultFund: string | null = null;

	// --- 6. frequency (comma list) -------------------------------------
	@property({ attribute: "frequency" })
	frequency = "one-time,weekly,monthly,annual";

	// --- 7. default-frequency -----------------------------------------
	@property({ attribute: "default-frequency" })
	defaultFrequency = "one-time";

	// --- 8. cover-fees (boolean, accepts "false") ----------------------
	@property({
		attribute: "cover-fees",
		converter: looseBooleanConverter,
		reflect: false,
	})
	coverFees = true;

	// --- 9. recurring (boolean, accepts "false") ----------------------
	@property({
		attribute: "recurring",
		converter: looseBooleanConverter,
		reflect: false,
	})
	recurring = true;

	// --- 10. theme -----------------------------------------------------
	@property({ reflect: true })
	theme: PresetName = "modern";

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

	// --- 18. trust-footer (boolean, default true) ---------------------
	// Per spec §6.1: the donor flow renders a "🔒 Bank-grade encryption ·
	// PCI DSS Level 1 · Processed by 1st Flock" footer by default.
	// Customers can opt out for white-label deployments by setting
	// trust-footer="false" OR by setting `trust_footer_visible: false`
	// in the hub theme JSON (see _shouldShowTrustFooter below).
	@property({
		attribute: "trust-footer",
		converter: looseBooleanConverter,
		reflect: false,
	})
	trustFooter: boolean | "true" | "false" = true;

	// --- internal state ------------------------------------------------

	/**
	 * Optional override for the API base URL. Useful for staging / sandbox
	 * environments. Not exposed as an HTML attribute (hosts pin to prod via
	 * the deployed bundle and override per-environment in their build).
	 */
	@property({ attribute: false })
	apiBaseUrl: string | undefined;

	/**
	 * Resolved CDN-load environment for this bundle. Lazily set by
	 * {@link _validatePublishableKey} (which runs on mount and on every
	 * `publishable-key` change). Exposed as a read-only getter
	 * ({@link sdkEnvironment}) so host pages can branch on it for
	 * analytics or feature gating.
	 *
	 * - `"live"` — bundle was served from `payments.1stflock.com`.
	 * - `"sandbox"` — bundle was served from `sandbox.payments.1stflock.com`.
	 * - `"unknown"` — anything else (localhost dev, legacy host, custom
	 *   dev domain). Cross-mismatch enforcement is skipped in this case;
	 *   the publishable-key prefix is the source of truth.
	 */
	private _sdkEnvironment: EmbedEnvironment = "unknown";

	/** Currently mounted portal element (modal/drawer); null when closed. */
	private _portal: FlockDonatePortal | null = null;

	/** True while the modal/drawer is open. */
	private _portalOpen = false;

	/**
	 * Backend client lazily constructed once we have a publishable key.
	 * Visible to tests via `backendClient` getter.
	 */
	private _backendClient: BackendClient | null = null;

	/** Cached config response. Null until /v1/embed/config completes. */
	private _embedConfig: EmbedConfig | null = null;

	/**
	 * Cached session id from the lazy-created `/v1/embed/sessions` call.
	 * Re-used for confirm so the API enforces idempotency on a single
	 * `session_id` per donor flow.
	 */
	private _sessionId: string | null = null;

	/** Bank-link token (only fetched when the donor opens the Bank tab). */
	private _bankLinkToken: string | null = null;

	/** Whether `flock-donation-opened` has fired for this lifetime. */
	private _hasFiredOpened = false;

	/** Highest step the donor has reached, used by `flock-donation-closed`. */
	private _stepReached = 0;

	/** State-changed listener hooked to whichever provider is active. */
	private _stateChangedListener: ((e: Event) => void) | null = null;

	/**
	 * Inline-mode handles. The shell renders the donor flow tree
	 * (provider → config-host → step-router) directly into its shadow DOM
	 * for inline mode. Modal/drawer modes mount the same tree as light-DOM
	 * children of the portal element (so it projects through portal's
	 * `<slot>`).
	 */
	@query("flock-donation-provider")
	private _inlineProvider?: FlockDonationProvider;

	@query("flock-step-router")
	private _inlineRouter?: FlockStepRouter;

	@query("flock-donate-config-host")
	private _inlineConfigHost?: FlockDonateConfigHost;

	static override styles = [
		trustFooterStyles,
		css`
		:host {
			display: block;
			font-family: var(--flock-font-body, system-ui, -apple-system, sans-serif);
			color: var(--flock-surface-foreground, #0f172a);
		}

		.flock-trigger-wrap {
			display: inline-flex;
		}

		.flock-trigger {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			min-height: 44px;
			padding: 0 24px;
			background: var(
				--flock-hero-gradient,
				var(--flock-primary, #1e3a8a)
			);
			color: var(--flock-primary-foreground, #ffffff);
			border: none;
			border-radius: var(--flock-radius, 12px);
			font: inherit;
			font-weight: 600;
			cursor: pointer;
			box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08),
				0 8px 24px -8px rgba(30, 58, 138, 0.4);
			transition: transform 120ms ease-out, box-shadow 180ms ease-out;
		}

		.flock-trigger:hover,
		.flock-trigger:focus-visible {
			transform: translateY(-1px);
			outline: none;
			box-shadow: 0 2px 4px rgba(15, 23, 42, 0.1),
				0 12px 28px -8px rgba(30, 58, 138, 0.5);
		}

		.flock-trigger:active {
			transform: translateY(0);
		}

		.flock-inline {
			display: block;
			padding: 24px;
			background: var(--flock-surface, #fafaf7);
			color: var(--flock-surface-foreground, #0f172a);
			border-radius: var(--flock-radius, 12px);
			box-shadow: var(
				--flock-card-shadow,
				0 1px 2px rgba(15, 23, 42, 0.04), 0 24px 48px -16px rgba(15, 23, 42, 0.18)
			);
		}
	`,
	];

	// ---- Lifecycle --------------------------------------------------------

	override connectedCallback(): void {
		super.connectedCallback();
		// Validate publishable-key shape on mount. Throws (caught here and
		// logged) so the host sees an actionable error in the console; Plan
		// 4E surfaces it as a `flock-donation-failed` CustomEvent on the
		// host window for runtime telemetry.
		this._validatePublishableKey();
		// Build the backend client + fetch /v1/embed/config in the background.
		// Non-blocking; the donor flow renders default config immediately.
		this._initBackend();
	}

	override disconnectedCallback(): void {
		// If the donor never completed but the embed is being torn down,
		// emit a "closed" event so analytics can record abandonment.
		this._maybeFireClosed();
		// Clean up any portal we created so it doesn't leak into the host's
		// body after the embed is removed from the page.
		this._teardownPortal();
		this._unhookStateListener();
		super.disconnectedCallback();
	}

	override attributeChangedCallback(
		name: string,
		old: string | null,
		value: string | null,
	): void {
		super.attributeChangedCallback(name, old, value);
		if (name === "publishable-key" && this.isConnected) {
			this._validatePublishableKey();
		}
	}

	override firstUpdated(): void {
		// Apply the theme on first paint; updated() doesn't fire for the
		// initial render unless a property has changed.
		this._applyTheme();
		// Wire the inline donor flow on first render (subsequent updates go
		// through `updated()`).
		if (this.mode === "inline") {
			this._wireInlineFlow();
			// Inline mode opens immediately; modal/drawer wait for trigger.
			this._fireOpened();
		}
	}

	// ---- Render ----------------------------------------------------------

	override render() {
		switch (this.mode) {
			case "modal":
				return renderModal({
					triggerLabel: this.triggerLabel,
					onTriggerClick: () => this._openPortal("modal"),
				});
			case "drawer":
				return renderDrawer({
					triggerLabel: this.triggerLabel,
					onTriggerClick: () => this._openPortal("drawer"),
				});
			default:
				return renderInline({ content: this._renderFlowTree() });
		}
	}

	override updated(changed: PropertyValues): void {
		super.updated(changed);
		// Re-apply theme tokens whenever the theme attribute changes.
		if (changed.has("theme")) {
			this._applyTheme();
		}
		// Wire the router → provider link AFTER first render so the @query
		// references resolve to the elements Lit just rendered. Also keep the
		// config-host's config in sync with the latest attribute values.
		if (this.mode === "inline") {
			this._wireInlineFlow();
		}
		// If a portal is open, push attribute changes into its mounted tree.
		if (this._portal && this._portalOpen) {
			this._syncPortalConfig();
		}
	}

	/**
	 * Build the in-shadow donor flow tree for inline mode. Plan 4C wires
	 * provider → config-host → step-router so steps consume both contexts
	 * and the router knows which provider to call setters on.
	 */
	private _renderFlowTree() {
		return html`
			<flock-donation-provider publishable-key=${this.publishableKey}>
				<flock-donate-config-host>
					<flock-step-router data-flock-flow-tree></flock-step-router>
				</flock-donate-config-host>
			</flock-donation-provider>
			${this._shouldShowTrustFooter() ? trustFooterTemplate : ""}
		`;
	}

	/**
	 * Trust footer visibility resolution (per spec §6.1):
	 *   * `trust-footer="false"` HTML attribute → hide (white-label).
	 *   * Hub theme JSON `trust_footer_visible: false` → hide.
	 *   * Default → show.
	 *
	 * Order matters: the HTML attribute is the customer's deployment-time
	 * choice; the hub config is their account-level default. The attribute
	 * wins so a single page can override the account default.
	 */
	private _shouldShowTrustFooter(): boolean {
		// Loose-boolean converter resolves "false" string to literal false;
		// any other value (true, "true", undefined) keeps the default true.
		if (this.trustFooter === false || this.trustFooter === "false") {
			return false;
		}
		const themeFlag = this._embedConfig?.theme_json?.trust_footer_visible;
		if (themeFlag === false) {
			return false;
		}
		return true;
	}

	private _wireInlineFlow(): void {
		if (this._inlineRouter && this._inlineProvider) {
			this._inlineRouter.provider = this._inlineProvider;
			this._inlineProvider.host = this;
			this._hookStateListener(this._inlineProvider);
			this._wireStepProperties(this._inlineRouter);
		}
		if (this._inlineConfigHost) {
			this._inlineConfigHost.config = this._buildConfig();
		}
	}

	/**
	 * Push backend client + tokenization key + lazy bank-link fetcher onto
	 * the currently-rendered step. The router renders one step at a time;
	 * this method runs after every update so newly-rendered steps pick up
	 * the wires. No-ops when steps don't expose the relevant properties.
	 */
	private _wireStepProperties(router: HTMLElement): void {
		const cardKey = this._embedConfig?.card_tokenization_public_key ?? null;
		// PaymentStep wiring.
		const payment = router.querySelector(
			"flock-step-payment",
		) as FlockStepPayment | null;
		if (payment) {
			payment.cardTokenizationKey = cardKey;
			payment.bankLinkToken = this._bankLinkToken;
			payment.requestBankLinkToken = (): Promise<string> =>
				this._fetchBankLinkToken();
		}
		// ConfirmationStep wiring.
		const confirmation = router.querySelector(
			"flock-step-confirmation",
		) as FlockStepConfirmation | null;
		if (confirmation && this._backendClient) {
			confirmation.client = this._backendClient;
		}
	}

	/**
	 * Lazily fetch a `bank_link_token` for the current donor flow. Reuses
	 * a cached token if one already exists for this session lifetime.
	 */
	private async _fetchBankLinkToken(): Promise<string> {
		if (this._bankLinkToken) return this._bankLinkToken;
		if (!this._backendClient) throw new Error("backend client unavailable");
		// Ensure we have a session id; if not, create one with ach=true.
		if (!this._sessionId) {
			const session = await this._backendClient.createSession({ ach: true });
			this._sessionId = session.session_id;
			if (this._inlineProvider) {
				this._inlineProvider.setSessionId(session.session_id);
			}
			if (session.bank_link_token) {
				this._bankLinkToken = session.bank_link_token;
				return this._bankLinkToken;
			}
		}
		// Existing session — start a new one specifically for ACH.
		const session = await this._backendClient.createSession({ ach: true });
		this._bankLinkToken = session.bank_link_token ?? "";
		if (!this._bankLinkToken) {
			throw new Error("no bank link token returned");
		}
		return this._bankLinkToken;
	}

	private _hookStateListener(provider: FlockDonationProvider): void {
		this._unhookStateListener();
		// Track previously-seen step + status so we only emit on transitions
		// (not on every unrelated state mutation like setAmount → setDonor).
		let lastStep: number = provider.state.currentStep;
		let lastStatus = provider.state.status;
		let lastFailureCode = provider.state.failureCode;
		const listener = (e: Event): void => {
			const state = (
				e as CustomEvent<{
					currentStep: number;
					status: string;
					failureCode: string | null;
					failureMessage: string | null;
				}>
			).detail;
			if (!state) return;
			if (
				typeof state.currentStep === "number" &&
				state.currentStep !== lastStep
			) {
				lastStep = state.currentStep;
				if (state.currentStep > this._stepReached) {
					this._stepReached = state.currentStep;
				}
				emitDonationEvent(this, "flock-donation-step", {
					step: state.currentStep,
					total: 9,
					fields: {},
				});
				// v1.1-B5: re-run step-property wiring whenever the rendered
				// step changes. The router swaps in a new step element on
				// `currentStep` mutation; without this re-wire, properties
				// like `confirmation.client = backendClient` only land on
				// the FIRST step rendered (because Lit's `updated()` on the
				// embed itself doesn't fire when the donor advances via the
				// provider). We schedule via queueMicrotask so the router
				// has a tick to re-render before we look up the new step.
				queueMicrotask(() => this._rewireForCurrentStep());
			}
			if (
				state.status === "failed" &&
				(state.status !== lastStatus || state.failureCode !== lastFailureCode)
			) {
				emitDonationEvent(this, "flock-donation-failed", {
					code: state.failureCode ?? "unknown_error",
					userMessage: state.failureMessage ?? "Something went wrong.",
					retryable: true,
				});
			}
			lastStatus = state.status as typeof lastStatus;
			lastFailureCode = state.failureCode;
		};
		provider.addEventListener("state-changed", listener);
		this._stateChangedListener = listener;
	}

	/**
	 * Re-run `_wireStepProperties` against whichever router is currently
	 * mounted (inline shadow root for inline mode; portal light DOM for
	 * modal/drawer). Safe to call repeatedly; the wirer is idempotent.
	 */
	private _rewireForCurrentStep(): void {
		if (this.mode === "inline" && this._inlineRouter) {
			this._wireStepProperties(this._inlineRouter);
			return;
		}
		if (this._portal) {
			const router = this._portal.querySelector("flock-step-router");
			if (router) this._wireStepProperties(router as HTMLElement);
		}
	}

	private _unhookStateListener(): void {
		if (this._stateChangedListener) {
			this._inlineProvider?.removeEventListener(
				"state-changed",
				this._stateChangedListener,
			);
			const portalProvider = this._portal?.querySelector(
				"flock-donation-provider",
			) as FlockDonationProvider | null;
			portalProvider?.removeEventListener(
				"state-changed",
				this._stateChangedListener,
			);
			this._stateChangedListener = null;
		}
	}

	private async _initBackend(): Promise<void> {
		if (!isValidPublishableKey(this.publishableKey)) return;
		this._backendClient = new BackendClient({
			publishableKey: this.publishableKey,
			baseUrl: this.apiBaseUrl,
		});
		try {
			const config = await this._backendClient.getConfig();
			this._embedConfig = config;
			// Re-wire the inline flow now that we have a tokenization key.
			if (this.mode === "inline") {
				this._wireInlineFlow();
			} else if (this._portal) {
				this._wirePortalSteps();
			}
			// Update the in-shadow config-host with the suggested amounts /
			// funds from the API (if no host attribute overrode them).
			this._mergeApiConfig();
		} catch {
			// Backend fetch failure is non-fatal — the donor flow still
			// renders with attribute-derived defaults. The error surfaces
			// when confirm runs.
		}
	}

	private _mergeApiConfig(): void {
		if (!this._embedConfig || !this._inlineConfigHost) return;
		// Only fill in missing fields so host attributes win.
		const current = this._inlineConfigHost.config;
		const merged: DonationFlowConfig = {
			...current,
			suggestedAmountsCents:
				current.suggestedAmountsCents.length > 0
					? current.suggestedAmountsCents
					: this._embedConfig.suggested_amounts_cents,
			funds:
				current.funds === null
					? this._embedConfig.funds.map((f) => ({ id: f.id, name: f.name }))
					: current.funds,
		};
		this._inlineConfigHost.config = merged;
	}

	private _wirePortalSteps(): void {
		if (!this._portal) return;
		const router = this._portal.querySelector("flock-step-router");
		if (router) this._wireStepProperties(router as HTMLElement);
	}

	/**
	 * Fire `flock-donation-opened` once per embed lifetime. Honors
	 * `data-no-analytics` (handled by `emitDonationEvent`).
	 */
	private _fireOpened(): void {
		if (this._hasFiredOpened) return;
		this._hasFiredOpened = true;
		emitDonationEvent(this, "flock-donation-opened", {
			orgId: this._embedConfig?.organization.id ?? "",
			source: this.mode,
		});
	}

	/**
	 * Fire `flock-donation-closed` if the donor abandoned the flow. We
	 * skip when the donor reached the success step (flock-donation-complete
	 * already fired from the step itself).
	 */
	private _maybeFireClosed(): void {
		if (!this._hasFiredOpened) return;
		// Don't fire closed if the donor completed successfully.
		const state = this._inlineProvider?.state;
		if (state?.confirmationId) return;
		emitDonationEvent(this, "flock-donation-closed", {
			stepReached: this._stepReached,
			abandonedAt: new Date().toISOString(),
		});
	}

	/**
	 * Translate `<flock-donate>` attributes into the structured
	 * `DonationFlowConfig` consumed by every step. Plan 4D will merge in
	 * `/v1/embed/config` (hub config) on top of this baseline.
	 */
	private _buildConfig(): DonationFlowConfig {
		const base = createDefaultConfig();
		// suggested-amounts: comma list of integers in DOLLARS, stored as
		// CENTS in the config.
		const amounts = this._parseIntList(this.suggestedAmounts);
		if (amounts) {
			base.suggestedAmountsCents = amounts.map((d) => d * 100);
		}
		base.minAmountCents = Math.max(1, this.minAmount) * 100;
		base.maxAmountCents = this.maxAmount !== null ? this.maxAmount * 100 : null;
		// frequencies: comma list of frequency identifiers
		const freqs = this._parseFrequencyList(this.frequency);
		if (freqs) base.frequencies = freqs;
		base.defaultFrequency = this._coerceFrequency(this.defaultFrequency);
		base.recurringEnabled = this.recurring;
		base.coverFeesEnabled = this.coverFees;
		// funds: null = use hub default; "" = explicit hide (empty array);
		// "a,b,c" = list of fund IDs
		base.funds = this._parseFundList(this.funds);
		base.defaultFundId = this.defaultFund;
		base.successMode = this.successMode;
		base.successUrl = this.successUrl;
		return base;
	}

	private _parseIntList(value: string | null): number[] | null {
		if (value === null) return null;
		if (value === "") return [];
		const parsed = value
			.split(",")
			.map((s) => Number.parseInt(s.trim(), 10))
			.filter((n) => Number.isFinite(n) && n > 0);
		return parsed.length > 0 ? parsed : null;
	}

	private _parseFrequencyList(
		value: string | null,
	): DonationFrequency[] | null {
		if (!value) return null;
		const parts = value
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		const valid: DonationFrequency[] = [];
		for (const p of parts) {
			if (
				p === "one-time" ||
				p === "weekly" ||
				p === "biweekly" ||
				p === "monthly" ||
				p === "annual"
			) {
				valid.push(p);
			}
		}
		return valid.length > 0 ? valid : null;
	}

	private _coerceFrequency(value: string): DonationFrequency {
		if (
			value === "one-time" ||
			value === "weekly" ||
			value === "biweekly" ||
			value === "monthly" ||
			value === "annual"
		) {
			return value;
		}
		return "one-time";
	}

	private _parseFundList(value: string | null): FlockFund[] | null {
		// `funds` attribute: null = use hub default (rendered as null = picker
		// hidden until Plan 4D fetches hub config); "" = explicit hide;
		// "a,b,c" = list of fund IDs (we render minimal Fund records — Plan 4D
		// will overlay names/descriptions from hub config).
		if (value === null) return null;
		if (value === "") return [];
		const ids = value
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		if (ids.length === 0) return [];
		return ids.map((id) => ({ id, name: this._titleCaseId(id) }));
	}

	private _titleCaseId(id: string): string {
		return id.replace(/[-_]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
	}

	// ---- Internals -------------------------------------------------------

	private _validatePublishableKey(): void {
		const key = this.publishableKey;
		// Detect the CDN-load environment up front so we can use it both
		// in the cross-mismatch check (when a key is supplied) and in
		// the `sdkEnvironment` getter regardless. Detection is cheap —
		// it reads `document.currentScript?.src` (or `import.meta.url`)
		// once per call and parses the URL with the global URL ctor.
		this._sdkEnvironment = detectEmbedEnvironment();
		if (!key) {
			console.error("<flock-donate>: 'publishable-key' attribute is required.");
			return;
		}
		if (!isValidPublishableKey(key)) {
			console.error(
				`<flock-donate>: 'publishable-key' attribute is not a valid pk_(live|test)_… key. Got: ${key}`,
			);
			// Don't run the cross-mismatch check on a malformed key — the
			// shape error above already tells the customer what's wrong.
			return;
		}
		try {
			assertKeyMatchesEmbedEnvironment(this._sdkEnvironment, key);
		} catch (err) {
			// Surface as a console error (matches existing behavior for
			// missing-key / shape errors) so the customer sees an
			// actionable message in DevTools. Plan 4E may upgrade this to
			// a `flock-donation-failed` CustomEvent for runtime telemetry;
			// for now we keep parity with the other validation branches.
			console.error(err instanceof Error ? err.message : String(err));
		}
	}

	/**
	 * Resolved CDN-load environment for this bundle. Available after the
	 * element has mounted (and re-evaluated whenever the
	 * `publishable-key` attribute changes).
	 */
	get sdkEnvironment(): EmbedEnvironment {
		return this._sdkEnvironment;
	}

	/** Inject the resolved theme tokens as inline CSS custom properties. */
	private _applyTheme(): void {
		if (!this.shadowRoot) return;
		const tokens = resolveTheme({ preset: this.theme });
		const cssText = `:host { ${tokensToCssRule(tokens)} }`;

		// Reuse a single <style> element across re-renders so we don't pile
		// up dozens of stale style nodes.
		let styleEl = this.shadowRoot.querySelector<HTMLStyleElement>(
			"style[data-flock-theme]",
		);
		if (!styleEl) {
			styleEl = document.createElement("style");
			styleEl.setAttribute("data-flock-theme", "");
			this.shadowRoot.appendChild(styleEl);
		}
		styleEl.textContent = cssText;
	}

	private _openPortal(kind: PortalKind): void {
		// Capture the element that triggered the open (button, link, or
		// programmatic caller's activeElement) so the focus-trap can
		// restore focus there on close. We look at the trigger button in
		// our own shadow root first; if that's not available, fall back
		// to whatever was active in the document at click time.
		const trigger =
			this.shadowRoot?.querySelector<HTMLElement>(".flock-trigger") ??
			(document.activeElement as HTMLElement | null) ??
			null;
		if (this._portal) {
			// Already mounted — just open it.
			this._portal.kind = kind;
			this._portal.returnFocusTo = trigger;
			this._portal.open = true;
			this._portalOpen = true;
			this._fireOpened();
			return;
		}
		const portal = document.createElement(
			"flock-donate-portal",
		) as FlockDonatePortal;
		portal.kind = kind;
		portal.returnFocusTo = trigger;
		portal.open = true;

		// Build the donor flow tree as light-DOM children of the portal so
		// the portal's `<slot>` projects them into its own shadow body.
		// Provider → ConfigHost → Router gives the descendants both
		// donationContext and donationConfigContext.
		const provider = document.createElement(
			"flock-donation-provider",
		) as FlockDonationProvider;
		provider.setAttribute("publishable-key", this.publishableKey);
		provider.host = this;
		const configHost = document.createElement(
			"flock-donate-config-host",
		) as FlockDonateConfigHost;
		configHost.config = this._buildConfig();
		const router = document.createElement(
			"flock-step-router",
		) as FlockStepRouter;
		router.setAttribute("data-flock-flow-tree", "");
		router.provider = provider;
		configHost.appendChild(router);
		provider.appendChild(configHost);
		portal.appendChild(provider);

		// Hook the state-changed listener so step events fire from the
		// portal's provider too.
		this._hookStateListener(provider);

		portal.addEventListener("portal-closed", () => {
			this._portalOpen = false;
			// Donor closed the modal/drawer without completing.
			this._maybeFireClosed();
		});

		document.body.appendChild(portal);
		this._portal = portal;
		this._portalOpen = true;
		// Wire backend client + tokenization key into the new portal-mounted
		// router (which contains the just-rendered AmountStep, but later
		// steps will be wired on subsequent `updated` cycles via _syncPortalConfig).
		queueMicrotask(() => this._wirePortalSteps());
		this._fireOpened();
	}

	/**
	 * Reflect the latest attribute-derived config into the portal's mounted
	 * config-host element when a host changes attributes while the modal is
	 * open. Called from `updated()` when the portal is open.
	 */
	private _syncPortalConfig(): void {
		if (!this._portal) return;
		const configHost = this._portal.querySelector(
			"flock-donate-config-host",
		) as FlockDonateConfigHost | null;
		if (configHost) configHost.config = this._buildConfig();
		this._wirePortalSteps();
	}

	private _teardownPortal(): void {
		if (this._portal) {
			this._portal.remove();
			this._portal = null;
			this._portalOpen = false;
		}
	}

	// ---- Test-facing API (intentionally minimal) -------------------------

	/** True when the modal/drawer is currently mounted and open. */
	get portalOpen(): boolean {
		return this._portalOpen;
	}

	/** Reference to the live portal element, or null when closed. */
	get portalElement(): FlockDonatePortal | null {
		return this._portal;
	}

	/** Access the backend client (null until /v1/embed/config completes). */
	get backendClient(): BackendClient | null {
		return this._backendClient;
	}

	/** The cached embed config, or null until the API call resolves. */
	get embedConfig(): EmbedConfig | null {
		return this._embedConfig;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-donate": FlockDonate;
	}
}
