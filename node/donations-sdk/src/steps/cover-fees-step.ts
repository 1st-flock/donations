/**
 * `<flock-step-cover-fees>` — step 5 of 9. Donor opts in/out of covering the
 * processor fee so the recipient receives the full pledged amount.
 *
 * UI:
 *   - Toggle (checkbox-styled-as-switch). Default ON when
 *     `config.coverFeesEnabled` is true (host attr `cover-fees="true"`).
 *   - Live fee breakdown:
 *       Donation:        $X.XX
 *       Processing fee:  $Y.YY
 *       Total charge:    $Z.ZZ
 *   - Auto-skip when `config.coverFeesEnabled === false`.
 *
 * Fee math is a placeholder estimate; Plan 4D will fetch real platform fee
 * rates from `/v1/embed/config` and replace the `estimateFee()` helper.
 */

import { type PropertyValues, css, html } from "lit";
import { customElement } from "lit/decorators.js";

import { formatCentsCurrency } from "./amount-step.js";
import { sharedStepStyles } from "./shared-styles.js";
import { FlockStepBase } from "./step-base.js";

/** Placeholder card-rate estimate (2.9% + $0.30). */
export function estimateCardFeeCents(amountCents: number): number {
	return Math.round(amountCents * 0.029) + 30;
}

/** Placeholder bank-rate estimate (0.8% capped at $5). */
export function estimateBankFeeCents(amountCents: number): number {
	return Math.min(Math.round(amountCents * 0.008), 500);
}

/**
 * Estimate the processor fee for a given amount + payment method. Returns
 * cents. Used for the live "Total charge" display before any real
 * tokenization happens; Plan 4D replaces this with platform-fees-from-API.
 */
export function estimateFeeCents(
	amountCents: number,
	method: "card" | "ach" | null,
): number {
	if (amountCents <= 0) return 0;
	if (method === "ach") return estimateBankFeeCents(amountCents);
	// Default to card (most common path) when method is unknown.
	return estimateCardFeeCents(amountCents);
}

@customElement("flock-step-cover-fees")
export class FlockStepCoverFees extends FlockStepBase {
	private _hasInitialized = false;

	static override styles = [
		sharedStepStyles,
		css`
			.toggle-row {
				display: flex;
				align-items: flex-start;
				gap: 12px;
				padding: 16px;
				border: 1px solid var(--flock-border, #e4e4e0);
				border-radius: var(--flock-radius, 12px);
				margin-bottom: 16px;
				cursor: pointer;
				background: var(--flock-surface, #fafaf7);
			}

			.toggle-row:hover {
				border-color: var(--flock-primary, #1e3a8a);
			}

			.toggle {
				position: relative;
				flex: 0 0 auto;
				width: 44px;
				height: 24px;
				border-radius: 12px;
				background: var(--flock-border, #e4e4e0);
			}

			.toggle::after {
				content: "";
				position: absolute;
				top: 2px;
				left: 2px;
				width: 20px;
				height: 20px;
				border-radius: 50%;
				background: white;
				box-shadow: 0 1px 2px rgba(15, 23, 42, 0.16);
			}

			.toggle[data-on="true"] {
				background: var(--flock-primary, #1e3a8a);
			}

			.toggle[data-on="true"]::after {
				transform: translateX(20px);
			}

			.toggle-text {
				flex: 1;
				display: flex;
				flex-direction: column;
				gap: 4px;
			}

			.toggle-label {
				font-weight: 600;
				font-size: 14px;
			}

			.toggle-help {
				font-size: 13px;
				color: var(--flock-surface-muted-foreground, #475569);
			}

			.breakdown {
				display: flex;
				flex-direction: column;
				gap: 8px;
				padding: 16px;
				background: var(--flock-surface-muted, #f1f1ec);
				border-radius: var(--flock-radius, 12px);
				margin-bottom: 16px;
				font-variant-numeric: tabular-nums;
			}

			.breakdown-row {
				display: flex;
				justify-content: space-between;
				font-size: 14px;
			}

			.breakdown-row.total {
				padding-top: 8px;
				margin-top: 4px;
				border-top: 1px solid var(--flock-border, #e4e4e0);
				font-weight: 600;
				font-size: 16px;
			}
		`,
	];

	override firstUpdated(): void {
		this._maybeInitialize();
	}

	override updated(_changed: PropertyValues): void {
		this._maybeInitialize();
	}

	private _maybeInitialize(): void {
		if (this._hasInitialized) return;
		if (!this.donationConfig) return;
		this._hasInitialized = true;
		if (!this.donationConfig.coverFeesEnabled) {
			this._dispatchNext();
		}
	}

	override render() {
		if (!this.donationConfig.coverFeesEnabled) {
			return html`<div data-skip="true"></div>`;
		}

		const amount = this.donationState?.amountCents ?? 0;
		const method = this.donationState?.paymentMethod ?? null;
		const fee = estimateFeeCents(amount, method);
		const coverOn = this.donationState?.coverFees ?? true;
		const total = coverOn ? amount + fee : amount;

		return html`
			<h2 class="heading">Cover the processing fee?</h2>
			<button
				type="button"
				class="toggle-row"
				role="switch"
				aria-checked=${coverOn}
				data-testid="cover-fees-toggle"
				@click=${this._toggle}
			>
				<span class="toggle" data-on=${coverOn}></span>
				<span class="toggle-text">
					<span class="toggle-label"
						>I'll cover the processing fees so my full gift goes to the
						organization</span
					>
					<span class="toggle-help"
						>Adds an estimated ${formatCentsCurrency(fee)} to your charge.</span
					>
				</span>
			</button>

			<div class="breakdown" data-testid="fee-breakdown" aria-live="polite">
				<div class="breakdown-row">
					<span>Donation</span>
					<span data-testid="bd-donation"
						>${formatCentsCurrency(amount)}</span
					>
				</div>
				<div class="breakdown-row">
					<span>Processing fee</span>
					<span data-testid="bd-fee"
						>${coverOn ? formatCentsCurrency(fee) : formatCentsCurrency(0)}</span
					>
				</div>
				<div class="breakdown-row total">
					<span>Total charge</span>
					<span data-testid="bd-total"
						>${formatCentsCurrency(total)}</span
					>
				</div>
			</div>

			<div class="actions">
				<button
					type="button"
					class="button button-secondary"
					data-testid="cover-fees-prev"
					@click=${this._dispatchPrev}
				>
					Back
				</button>
				<button
					type="button"
					class="button button-primary"
					data-testid="cover-fees-next"
					@click=${this._dispatchNext}
				>
					Continue
				</button>
			</div>
		`;
	}

	private _toggle = (): void => {
		const next = !(this.donationState?.coverFees ?? true);
		this.provider?.setCoverFees(next);
	};
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-cover-fees": FlockStepCoverFees;
	}
}
