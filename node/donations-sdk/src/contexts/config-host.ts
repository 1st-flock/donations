/**
 * `<flock-donate-config-host>` — a tiny invisible Lit element whose only job
 * is to provide `donationConfigContext` to its descendants. Used by the
 * `<flock-donate>` shell to surface the host-supplied configuration
 * (`suggested-amounts`, `min-amount`, `funds`, …) to the step components.
 *
 * Why a dedicated element? The shell already provides theme + the donor
 * state machinery; rather than overloading it with one more @provide
 * concern (and risking a circular import between shell and step-router),
 * we use a small dedicated element. It also makes the config context
 * available wherever this element is mounted — including inside the
 * portal element for modal/drawer modes.
 */

import { ContextProvider } from "@lit/context";
import { LitElement } from "lit";
import { customElement, property } from "lit/decorators.js";

import {
	type DonationFlowConfig,
	createDefaultConfig,
	donationConfigContext,
} from "./config-context.js";

@customElement("flock-donate-config-host")
export class FlockDonateConfigHost extends LitElement {
	// `:host { display: contents }` doesn't apply because we render into
	// light DOM (createRenderRoot returns `this`). Set the inline style
	// in connectedCallback so the host element doesn't collapse children
	// to zero height as a default `display: inline` custom element.
	override connectedCallback(): void {
		super.connectedCallback();
		this.style.display = "contents";
	}

	@property({ attribute: false })
	config: DonationFlowConfig = createDefaultConfig();

	private _provider = new ContextProvider(this, {
		context: donationConfigContext,
		initialValue: this.config,
	});

	override updated(changed: Map<string, unknown>): void {
		if (changed.has("config")) {
			this._provider.setValue(this.config);
		}
	}

	override createRenderRoot(): this {
		// Light DOM so children render in document order — important for
		// portal projection.
		return this;
	}

	override render(): unknown {
		return null;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-donate-config-host": FlockDonateConfigHost;
	}
}
