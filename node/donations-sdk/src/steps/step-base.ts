/**
 * Shared base class for the 9 donor-flow step components. Provides:
 *
 *   - `donationState` — reactive `@consume` of the donor flow context. Steps
 *     bind UI to this directly.
 *   - `provider` — handle to the `<flock-donation-provider>` for state
 *     mutations (`setAmount`, `setFrequency`, …). Set by the router when it
 *     renders the step element.
 *   - `_dispatchNext()` / `_dispatchPrev()` — fire bubbling, composed
 *     navigation events that the step router catches.
 *
 * Each concrete step subclasses this and renders inside its own Shadow DOM
 * so the host page's CSS cannot leak in or out.
 */

import { consume } from "@lit/context";
import { LitElement } from "lit";
import { property, state } from "lit/decorators.js";

import {
	type DonationFlowConfig,
	createDefaultConfig,
	donationConfigContext,
} from "../contexts/config-context.js";
import {
	type DonationFlowState,
	type FlockDonationProvider,
	donationContext,
} from "../contexts/donation-context.js";

export class FlockStepBase extends LitElement {
	@consume({ context: donationContext, subscribe: true })
	@state()
	protected donationState?: DonationFlowState;

	@consume({ context: donationConfigContext, subscribe: true })
	@state()
	protected donationConfig: DonationFlowConfig = createDefaultConfig();

	/** Set by the router (or tests) so the step can call setters. */
	@property({ attribute: false })
	provider: FlockDonationProvider | null = null;

	/**
	 * Fire `flock-step-next` so the router advances. We use bubbling +
	 * composed:true so the event crosses every Shadow DOM boundary (the
	 * step's own root → router's light DOM → shell's shadow).
	 */
	protected _dispatchNext(): void {
		this.dispatchEvent(
			new CustomEvent("flock-step-next", { bubbles: true, composed: true }),
		);
	}

	protected _dispatchPrev(): void {
		this.dispatchEvent(
			new CustomEvent("flock-step-prev", { bubbles: true, composed: true }),
		);
	}
}
