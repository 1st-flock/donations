/**
 * `<flock-step-frequency>` — step 2 of 9. Donor picks a recurrence cadence.
 *
 * UI: segmented control over the enabled frequencies (one-time, weekly,
 * biweekly, monthly, annual). Pre-selected to `defaultFrequency`.
 *
 * Auto-skip: when only `one-time` is enabled (or the frequencies array is
 * empty), the step skips itself in `firstUpdated()` to avoid forcing the
 * donor to confirm a one-option control.
 */

import { css, html } from "lit";
import { customElement } from "lit/decorators.js";

import type { DonationFrequency } from "../contexts/donation-context.js";
import { sharedStepStyles } from "./shared-styles.js";
import { FlockStepBase } from "./step-base.js";

const FREQUENCY_LABELS: Record<DonationFrequency, string> = {
	"one-time": "One time",
	weekly: "Weekly",
	biweekly: "Every 2 weeks",
	monthly: "Monthly",
	annual: "Annually",
};

@customElement("flock-step-frequency")
export class FlockStepFrequency extends FlockStepBase {
	private _hasInitialized = false;

	static override styles = [
		sharedStepStyles,
		css`
			.segments {
				display: flex;
				flex-wrap: wrap;
				gap: 4px;
				padding: 4px;
				background: var(--flock-surface-muted, #f1f1ec);
				border-radius: var(--flock-radius, 12px);
				margin-bottom: 24px;
			}

			.segment {
				flex: 1 1 auto;
				min-height: 40px;
				padding: 0 12px;
				border: none;
				background: transparent;
				color: inherit;
				font: inherit;
				font-weight: 500;
				border-radius: calc(var(--flock-radius, 12px) - 4px);
				cursor: pointer;
			}

			.segment[aria-pressed="true"] {
				background: var(--flock-card, #ffffff);
				color: var(--flock-primary, #1e3a8a);
				box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
				font-weight: 600;
			}

			.segment:hover:not([aria-pressed="true"]),
			.segment:focus-visible:not([aria-pressed="true"]) {
				background: rgba(255, 255, 255, 0.5);
				outline: none;
			}
		`,
	];

	override firstUpdated(): void {
		// Auto-skip when only one-time is allowed. We mark _hasInitialized so
		// re-renders don't repeatedly fire the skip event.
		if (this._hasInitialized) return;
		this._hasInitialized = true;
		const enabled = this._enabledFrequencies();
		if (enabled.length <= 1) {
			// Single option (or none) → auto-skip forward.
			this._dispatchNext();
			return;
		}
		// Hydrate the selected frequency from defaultFrequency if state has
		// the spec-default of "one-time" but defaultFrequency is something
		// else (host opted to start on monthly, say). Defer to a microtask
		// so we don't trigger an update during the current update cycle.
		const defaultFreq = this.donationConfig.defaultFrequency;
		if (
			this.donationState?.frequency === "one-time" &&
			defaultFreq !== "one-time" &&
			enabled.includes(defaultFreq)
		) {
			queueMicrotask(() => this.provider?.setFrequency(defaultFreq));
		}
	}

	override render() {
		const enabled = this._enabledFrequencies();
		// During auto-skip render nothing visible.
		if (enabled.length <= 1) return html`<div data-skip="true"></div>`;
		const current = this.donationState?.frequency ?? "one-time";

		return html`
			<h2 class="heading">How often?</h2>
			<div class="segments" role="radiogroup" aria-label="Donation frequency">
				${enabled.map(
					(f) => html`<button
						type="button"
						class="segment"
						role="radio"
						aria-checked=${current === f}
						aria-pressed=${current === f}
						data-frequency=${f}
						@click=${() => this._select(f)}
					>
						${FREQUENCY_LABELS[f]}
					</button>`,
				)}
			</div>

			<div class="actions">
				<button
					type="button"
					class="button button-secondary"
					data-testid="frequency-prev"
					@click=${this._dispatchPrev}
				>
					Back
				</button>
				<button
					type="button"
					class="button button-primary"
					data-testid="frequency-next"
					@click=${this._dispatchNext}
				>
					Continue
				</button>
			</div>
		`;
	}

	private _select(f: DonationFrequency): void {
		this.provider?.setFrequency(f);
	}

	private _enabledFrequencies(): DonationFrequency[] {
		return this.donationConfig.frequencies ?? [];
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-frequency": FlockStepFrequency;
	}
}
