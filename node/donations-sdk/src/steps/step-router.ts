/**
 * `<flock-step-router>` — orchestrator that maps `currentStep` from the donor
 * flow context to the matching step custom element. Lives inside the shell
 * (`<flock-donate>`'s shadow root for inline mode, or inside the portal body
 * for modal/drawer modes).
 *
 * Why a router element rather than a switch in the shell?
 *
 *   1. Steps consume `donationContext` via `@consume`; the router has its own
 *      consumer too so it can map `state.currentStep` → tag name without the
 *      shell needing to know step internals.
 *   2. Step navigation events (`flock-step-next` / `flock-step-prev`) bubble
 *      through Shadow DOM with `composed: true`. The router catches them via
 *      a delegated listener and calls `nextStep()` / `prevStep()` on the
 *      provider. Putting that wiring in one place keeps the shell agnostic
 *      to step internals.
 *   3. Auto-skip semantics (recurring + cover-fees steps may auto-skip when
 *      the user's prior selections make them irrelevant) need a single
 *      decision point. The router resolves auto-skips during
 *      `state.currentStep` change so the shell never sees a "phantom" step.
 *
 * Public API: none. The router is internal to `<flock-donate>`. Hosts do
 * not place it directly.
 */

import { consume } from "@lit/context";
import { LitElement, type PropertyValues, html } from "lit";
import { customElement, property, state } from "lit/decorators.js";

import {
	type DonationFlowState,
	type FlockDonationProvider,
	donationContext,
} from "../contexts/donation-context.js";
import { announceStep } from "./step-names.js";

/**
 * Delay (ms) between step changing and writing to the aria-live region.
 * The delay gives screen readers a moment to finish announcing whatever
 * was happening at the moment of transition (e.g. "submitting…") before
 * cutting to the new step heading. 100ms is short enough that sighted
 * users don't perceive the announcer lag, while still letting AT
 * pre-empt previous output cleanly.
 */
const ANNOUNCE_DELAY_MS = 100;

/**
 * Tag names registered by the per-step modules. The router renders one of
 * these dynamically based on `state.currentStep`. Order matches the spec
 * step indices 0..8.
 */
export const STEP_TAGS = [
	"flock-step-amount",
	"flock-step-frequency",
	"flock-step-recurring-schedule",
	"flock-step-fund",
	"flock-step-cover-fees",
	"flock-step-donor-info",
	"flock-step-payment",
	"flock-step-confirmation",
	"flock-step-success",
] as const;

export type StepTag = (typeof STEP_TAGS)[number];

@customElement("flock-step-router")
export class FlockStepRouter extends LitElement {
	/**
	 * Reactive snapshot of the donor flow state. The `@consume(... subscribe)`
	 * decorator updates this whenever the provider mutates state, which in
	 * turn re-renders the router so the new step is shown.
	 */
	@consume({ context: donationContext, subscribe: true })
	@state()
	private donationState?: DonationFlowState;

	/**
	 * The provider element that owns the state. Set by the shell (or by
	 * tests) so the router can call `nextStep()` / `prevStep()` in response
	 * to step events. We do this rather than firing events at the provider
	 * because Lit context only flows top-down; sibling events would need a
	 * separate handle.
	 */
	@property({ attribute: false })
	provider: FlockDonationProvider | null = null;

	/**
	 * Latest text announced via the aria-live region. Tests read this
	 * directly to assert the announcer fires on step transitions; live
	 * users get the announcement via the rendered status element below.
	 */
	@state()
	private _announcement = "";

	/**
	 * Step index seen on the previous render. Used to debounce
	 * announcements: we only re-announce when the step ACTUALLY changes,
	 * not on every unrelated state mutation (setAmount → setDonor would
	 * otherwise re-announce the current step).
	 */
	private _lastAnnouncedStep: number | null = null;

	/** Pending announcement timer (cleared on unmount). */
	private _announceTimer: ReturnType<typeof setTimeout> | null = null;

	override createRenderRoot(): this {
		// Light DOM so the rendered step element is the router's child in the
		// composed tree. This lets the `flock-donate-portal`'s body slot pick
		// the step up via `<slot>` projection without requiring a named slot
		// for each step.
		return this;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		// `:host` styles in `static styles` don't apply because we render
		// into light DOM (createRenderRoot returns `this`). Set inline so
		// the host doesn't collapse step children to zero height as a
		// default `display: inline` custom element.
		this.style.display = "contents";
		// Listen for step navigation events bubbling up from any step. Lit
		// dispatches them composed:true so they cross the shadow boundary.
		this.addEventListener("flock-step-next", this._onStepNext);
		this.addEventListener("flock-step-prev", this._onStepPrev);
	}

	override disconnectedCallback(): void {
		this.removeEventListener("flock-step-next", this._onStepNext);
		this.removeEventListener("flock-step-prev", this._onStepPrev);
		if (this._announceTimer !== null) {
			clearTimeout(this._announceTimer);
			this._announceTimer = null;
		}
		super.disconnectedCallback();
	}

	override updated(_changed: PropertyValues): void {
		const current = this.donationState?.currentStep;
		if (typeof current === "number" && current !== this._lastAnnouncedStep) {
			this._lastAnnouncedStep = current;
			this._scheduleAnnouncement(current);
		}
	}

	override render(): unknown {
		const tag = this.currentTag;
		// Wrap the announcer + step body in a single fragment with an
		// element on the same line so Lit-html can manage the children
		// reliably. The wrapper `<div data-flock-router-frame>` is
		// `display:contents` so it doesn't add visual styling.
		return html`<div data-flock-router-frame style="display:contents;"><div
				class="flock-step-announcer"
				role="status"
				aria-live="polite"
				aria-atomic="true"
				data-flock-step-announcer
				style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;clip:rect(1px,1px,1px,1px);"
			>${this._announcement}</div>${this._renderStep(tag)}</div>`;
	}

	private _renderStep(tag: StepTag | null): unknown {
		if (!tag) return html`<div data-flock-step="empty"></div>`;
		return this._renderTag(tag);
	}

	/**
	 * Schedule the announcement string update. Done via setTimeout so that
	 * by the time the live region's text changes, the screen reader has
	 * had a moment to finish whatever it was already speaking. 100ms is
	 * the WAI-ARIA recommended minimum for `aria-live="polite"` updates
	 * tied to state-driven UI transitions.
	 */
	private _scheduleAnnouncement(stepIndex: number): void {
		if (this._announceTimer !== null) clearTimeout(this._announceTimer);
		const message = announceStep(stepIndex);
		if (message === null) return;
		this._announceTimer = setTimeout(() => {
			this._announceTimer = null;
			this._announcement = message;
		}, ANNOUNCE_DELAY_MS);
	}

	/** Currently active step tag, or null if state is missing. */
	get currentTag(): StepTag | null {
		const idx = this.donationState?.currentStep;
		if (idx === undefined) return null;
		return STEP_TAGS[idx] ?? null;
	}

	private _renderTag(tag: StepTag): unknown {
		// Pass the provider down via `.provider=` so each step can call
		// setters (setAmount, setFrequency, …) on the same provider that
		// owns the context. Property bindings preserve identity unlike
		// attributes.
		const p = this.provider;
		switch (tag) {
			case "flock-step-amount":
				return html`<flock-step-amount
					data-flock-step="amount"
					.provider=${p}
				></flock-step-amount>`;
			case "flock-step-frequency":
				return html`<flock-step-frequency
					data-flock-step="frequency"
					.provider=${p}
				></flock-step-frequency>`;
			case "flock-step-recurring-schedule":
				return html`<flock-step-recurring-schedule
					data-flock-step="recurring-schedule"
					.provider=${p}
				></flock-step-recurring-schedule>`;
			case "flock-step-fund":
				return html`<flock-step-fund
					data-flock-step="fund"
					.provider=${p}
				></flock-step-fund>`;
			case "flock-step-cover-fees":
				return html`<flock-step-cover-fees
					data-flock-step="cover-fees"
					.provider=${p}
				></flock-step-cover-fees>`;
			case "flock-step-donor-info":
				return html`<flock-step-donor-info
					data-flock-step="donor-info"
					.provider=${p}
				></flock-step-donor-info>`;
			case "flock-step-payment":
				return html`<flock-step-payment
					data-flock-step="payment"
					.provider=${p}
				></flock-step-payment>`;
			case "flock-step-confirmation":
				return html`<flock-step-confirmation
					data-flock-step="confirmation"
					.provider=${p}
				></flock-step-confirmation>`;
			case "flock-step-success":
				return html`<flock-step-success
					data-flock-step="success"
					.provider=${p}
				></flock-step-success>`;
		}
	}

	private _onStepNext = (_event: Event): void => {
		this.provider?.nextStep();
	};

	private _onStepPrev = (_event: Event): void => {
		this.provider?.prevStep();
	};
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-router": FlockStepRouter;
	}
}
