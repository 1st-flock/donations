/**
 * Internal test helpers for step components. Not exported from the package.
 *
 * Provides `mountStep(tagName)` which wires:
 *   - `<flock-donation-provider>` (provides donationContext + state setters)
 *   - A wrapper `<flock-step-test-host>` that provides the config context
 *     (mirrors what `<flock-donate>` will do at runtime)
 *   - The requested step element with `.provider=` set
 *
 * Returns handles to all three so individual tests can drive setters and
 * assert on rendered DOM.
 */

import { ContextProvider } from "@lit/context";
import { LitElement } from "lit";
import { customElement, property } from "lit/decorators.js";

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

import type { FlockStepBase } from "./step-base.js";

/**
 * Test-only host that surfaces both donation state and config contexts to
 * descendant step elements. Mirrors what the production shell does — but
 * without the full attribute / theme machinery so tests stay focused.
 */
@customElement("flock-step-test-host")
export class FlockStepTestHost extends LitElement {
	@property({ attribute: false })
	config: DonationFlowConfig = createDefaultConfig();

	private _configProvider = new ContextProvider(this, {
		context: donationConfigContext,
		initialValue: this.config,
	});

	override updated(changed: Map<string, unknown>): void {
		if (changed.has("config")) {
			this._configProvider.setValue(this.config);
		}
	}

	override createRenderRoot(): this {
		return this;
	}

	override render(): unknown {
		return null;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-test-host": FlockStepTestHost;
	}
}

export interface StepTestHandles<T extends FlockStepBase = FlockStepBase> {
	provider: FlockDonationProvider;
	host: FlockStepTestHost;
	step: T;
}

export interface MountStepOptions {
	publishableKey?: string;
	config?: Partial<DonationFlowConfig>;
	/**
	 * Mutate the provider's state BEFORE the step is appended to the DOM.
	 * Use this to seed e.g. `frequency: 'monthly'` so a step that auto-skips
	 * on `one-time` doesn't skip during your render assertions.
	 */
	seedState?: (state: DonationFlowState) => DonationFlowState;
}

/**
 * Mount a step element wired to a provider + config-host. The returned
 * handles let tests call setters (`provider.setAmount(...)`) and inspect
 * shadow DOM.
 *
 * @example
 *   const { provider, step } = await mountStep<FlockStepAmount>('flock-step-amount');
 *   provider.setAmount(2500);
 *   await step.updateComplete;
 *   expect(...).toBe(...);
 */
export async function mountStep<T extends FlockStepBase>(
	tagName: string,
	options: MountStepOptions = {},
): Promise<StepTestHandles<T>> {
	// 1. donation provider — owns state + provides donationContext.
	const provider = document.createElement(
		"flock-donation-provider",
	) as FlockDonationProvider;
	provider.setAttribute(
		"publishable-key",
		options.publishableKey ?? "pk_test_step",
	);

	// 2. test host — provides config context.
	const host = document.createElement(
		"flock-step-test-host",
	) as FlockStepTestHost;
	if (options.config) {
		host.config = { ...createDefaultConfig(), ...options.config };
	}

	// 3. attach provider/host to DOM so context plumbing initializes.
	provider.appendChild(host);
	document.body.appendChild(provider);
	await provider.updateComplete;
	await host.updateComplete;

	// 4. seed state BEFORE the step is created so the step's firstUpdated
	// observes the seeded state (this matters for auto-skip steps).
	if (options.seedState) {
		provider.replaceState(options.seedState(provider.state));
	}

	// 5. the step element under test.
	const step = document.createElement(tagName) as T;
	step.provider = provider;
	host.appendChild(step);

	await provider.updateComplete;
	await host.updateComplete;
	await step.updateComplete;

	// One more microtask so context consumers in step finish syncing.
	await Promise.resolve();
	await step.updateComplete;

	return { provider, host, step };
}

/** Tear down everything mountStep created. */
export function unmountAll(): void {
	for (const e of document.body.querySelectorAll("flock-donation-provider"))
		e.remove();
}
