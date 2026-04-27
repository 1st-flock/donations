/**
 * Donor flow context — single shared state object for all `<flock-donate>`
 * step components (Plan 4C). Built on Lit's official context API so child
 * step elements can `@consume` the donation state without prop-drilling.
 *
 * This module ships:
 *   - `DonationFlowState` — canonical shape of the donor flow state
 *   - `createDefaultState(publishableKey)` — factory that returns a fresh,
 *     spec-compliant default state
 *   - `donationContext` — Lit context object (`createContext`) keyed by
 *     `"flock-donate-context"`
 *   - `<flock-donation-provider>` — provider element holding state and
 *     exposing setter methods; emits `state-changed` after every mutation
 *   - Action API — `setAmount`, `setFrequency`, `setFund`, `setCoverFees`,
 *     `setDonor`, `setPaymentMethod`, `setCardToken`, `setBankToken`,
 *     `nextStep`, `prevStep`, `goToStep`
 */

import { createContext } from "@lit/context";
import { ContextProvider } from "@lit/context";
import { LitElement } from "lit";
import { customElement, property } from "lit/decorators.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Step index. 0 = Amount, 1 = Frequency, ..., 8 = Success. */
export type DonationStep = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export const MIN_STEP: DonationStep = 0;
export const MAX_STEP: DonationStep = 8;

export type DonationFrequency =
	| "one-time"
	| "weekly"
	| "biweekly"
	| "monthly"
	| "annual";

export type DonationEnvironment = "live" | "test";

export type PaymentMethodKind = "card" | "ach";

export type DonationStatus = "draft" | "submitting" | "succeeded" | "failed";

export interface DonorAddress {
	line1: string | null;
	line2: string | null;
	city: string | null;
	state: string | null;
	postalCode: string | null;
	country: string | null;
}

export interface DonorInfo {
	firstName: string;
	lastName: string;
	email: string;
	phone: string | null;
	address: DonorAddress | null;
}

/**
 * Canonical donor flow state. Shared by every step in the donor flow via
 * Lit context. All mutations go through the provider's action API so we can
 * emit `state-changed` events and trigger downstream re-renders.
 */
export interface DonationFlowState {
	// resolved from attributes + hub config
	publishableKey: string;
	environment: DonationEnvironment;
	orgId: string | null;

	// donor inputs
	amountCents: number | null;
	frequency: DonationFrequency;
	recurringStartDate: string | null;
	recurringIntervalCount: number;
	fundId: string | null;
	coverFees: boolean;

	donor: DonorInfo;

	paymentMethod: PaymentMethodKind | null;

	// tokens (set after tokenization step)
	cardToken: string | null;
	bankPublicToken: string | null;
	bankAccountId: string | null;

	// server response
	sessionId: string | null;
	confirmationId: string | null;

	// step state
	currentStep: DonationStep;
	status: DonationStatus;
	failureCode: string | null;
	failureMessage: string | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PUBLISHABLE_KEY_PATTERN = /^pk_(live|test)_[A-Za-z0-9_-]+$/;

/**
 * Derive `live` vs `test` environment from a publishable key prefix.
 * Returns `"test"` for any non-`pk_live_` key (defensive — invalid keys
 * default to test mode so accidental misconfiguration cannot move money).
 */
export function deriveEnvironment(publishableKey: string): DonationEnvironment {
	return publishableKey.startsWith("pk_live_") ? "live" : "test";
}

/** Cheap shape validation for `pk_(live|test)_…` publishable keys. */
export function isValidPublishableKey(key: string): boolean {
	return PUBLISHABLE_KEY_PATTERN.test(key);
}

/** Build a fresh default donor flow state for the given publishable key. */
export function createDefaultState(publishableKey: string): DonationFlowState {
	return {
		publishableKey,
		environment: deriveEnvironment(publishableKey),
		orgId: null,
		amountCents: null,
		frequency: "one-time",
		recurringStartDate: null,
		recurringIntervalCount: 1,
		fundId: null,
		coverFees: true,
		donor: {
			firstName: "",
			lastName: "",
			email: "",
			phone: null,
			address: null,
		},
		paymentMethod: null,
		cardToken: null,
		bankPublicToken: null,
		bankAccountId: null,
		sessionId: null,
		confirmationId: null,
		currentStep: 0,
		status: "draft",
		failureCode: null,
		failureMessage: null,
	};
}

/** Clamp a step value to the valid 0..8 range. */
export function clampStep(step: number): DonationStep {
	if (Number.isNaN(step) || step < MIN_STEP) return MIN_STEP;
	if (step > MAX_STEP) return MAX_STEP;
	return Math.floor(step) as DonationStep;
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

/**
 * Lit Context object for the donor flow state. Step components consume this
 * via `@consume({ context: donationContext })`; the provider element below
 * supplies it via `provide({ context: donationContext })`.
 */
export const donationContext = createContext<DonationFlowState>(
	"flock-donate-context",
);

// ---------------------------------------------------------------------------
// Provider element
// ---------------------------------------------------------------------------

/**
 * `<flock-donation-provider>` — holds the donor flow state and exposes it
 * via Lit context to every descendant. The state is mutated through the
 * action methods on this element (e.g. `setAmount`, `nextStep`) so we can
 * emit a `state-changed` event after each update for non-context consumers
 * (e.g. host-page analytics opt-in events in Plan 4E).
 *
 * Mutations are immutable: each setter replaces `state` with a shallow-copied
 * object so Lit's change detection picks up the swap.
 */
@customElement("flock-donation-provider")
export class FlockDonationProvider extends LitElement {
	@property({ attribute: "publishable-key" })
	publishableKey = "";

	/**
	 * Optional reference to the embed's host element (the `<flock-donate>`
	 * shell). Set by the shell so descendants can dispatch host events
	 * (Plan 4E) without traversing back up the tree to find it. Tests do
	 * not need to set this — events are fire-and-forget.
	 */
	@property({ attribute: false })
	host: HTMLElement | null = null;

	private _state: DonationFlowState = createDefaultState("");

	private _provider = new ContextProvider(this, {
		context: donationContext,
		initialValue: this._state,
	});

	get state(): DonationFlowState {
		return this._state;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		// Default custom-element `display: inline` collapses block children
		// to zero height. `display: contents` makes the host transparent
		// for layout while preserving DOM hierarchy.
		this.style.display = "contents";
		// Lazily build the default state once we have the publishable key.
		if (this._state.publishableKey === "" && this.publishableKey) {
			this._state = createDefaultState(this.publishableKey);
			this._provider.setValue(this._state);
		}
	}

	override updated(changed: Map<string, unknown>): void {
		if (changed.has("publishableKey") && this.publishableKey) {
			// Preserve donor-entered fields when the key changes; only refresh
			// publishableKey/environment so a host re-keying mid-flow doesn't
			// blow away the donor's typed amount.
			this._setState({
				...this._state,
				publishableKey: this.publishableKey,
				environment: deriveEnvironment(this.publishableKey),
			});
		}
	}

	override createRenderRoot(): this {
		// Render into light DOM so child elements (config-host, router,
		// steps) participate in the parent's layout flow directly. The
		// provider is purely a context wrapper — no visual representation.
		return this;
	}

	override render() {
		return null;
	}

	// ---- Action API -------------------------------------------------------

	setAmount(amountCents: number | null): void {
		this._setState({ ...this._state, amountCents });
	}

	setFrequency(frequency: DonationFrequency): void {
		this._setState({ ...this._state, frequency });
	}

	setRecurringSchedule(startDate: string | null, intervalCount = 1): void {
		this._setState({
			...this._state,
			recurringStartDate: startDate,
			recurringIntervalCount: Math.max(1, Math.floor(intervalCount)),
		});
	}

	setFund(fundId: string | null): void {
		this._setState({ ...this._state, fundId });
	}

	setCoverFees(coverFees: boolean): void {
		this._setState({ ...this._state, coverFees });
	}

	setDonor(donor: Partial<DonorInfo>): void {
		this._setState({
			...this._state,
			donor: { ...this._state.donor, ...donor },
		});
	}

	setPaymentMethod(paymentMethod: PaymentMethodKind | null): void {
		this._setState({ ...this._state, paymentMethod });
	}

	setCardToken(cardToken: string | null): void {
		this._setState({ ...this._state, cardToken });
	}

	setBankToken(publicToken: string | null, accountId: string | null): void {
		this._setState({
			...this._state,
			bankPublicToken: publicToken,
			bankAccountId: accountId,
		});
	}

	setStatus(
		status: DonationStatus,
		failure?: { code: string; message: string },
	): void {
		this._setState({
			...this._state,
			status,
			failureCode: failure?.code ?? null,
			failureMessage: failure?.message ?? null,
		});
	}

	setOrgId(orgId: string | null): void {
		this._setState({ ...this._state, orgId });
	}

	setSessionId(sessionId: string | null): void {
		this._setState({ ...this._state, sessionId });
	}

	setConfirmationId(confirmationId: string | null): void {
		this._setState({ ...this._state, confirmationId });
	}

	nextStep(): void {
		this.goToStep((this._state.currentStep + 1) as number);
	}

	prevStep(): void {
		this.goToStep((this._state.currentStep - 1) as number);
	}

	goToStep(step: number): void {
		const clamped = clampStep(step);
		if (clamped === this._state.currentStep) return;
		this._setState({ ...this._state, currentStep: clamped });
	}

	/** Replace the entire state. Useful for tests + future hub-config rehydrate. */
	replaceState(state: DonationFlowState): void {
		this._setState(state);
	}

	/**
	 * Reset the donor flow back to its initial state. Used by the success
	 * step's "Make another gift" button so the donor can start a fresh
	 * donation without reloading the embed. Identity-tier fields that
	 * came from configuration (publishableKey, environment, orgId) are
	 * PRESERVED — they don't change between gifts. Everything else —
	 * amount, donor, payment tokens, sessionId, confirmationId, status
	 * — is wiped back to the default-state shape.
	 */
	reset(): void {
		const fresh = createDefaultState(this._state.publishableKey);
		this._setState({
			...fresh,
			// Preserve identity / configuration that survives a "make
			// another gift" cycle.
			orgId: this._state.orgId,
		});
	}

	// ---- Internals --------------------------------------------------------

	private _setState(next: DonationFlowState): void {
		this._state = next;
		this._provider.setValue(next);
		this.dispatchEvent(
			new CustomEvent<DonationFlowState>("state-changed", {
				detail: next,
				bubbles: false,
				composed: false,
			}),
		);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-donation-provider": FlockDonationProvider;
	}
}
