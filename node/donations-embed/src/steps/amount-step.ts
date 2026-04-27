/**
 * `<flock-step-amount>` — step 1 of 9. Donor picks an amount.
 *
 * UI:
 *   - Suggested-amount pills (default 4 from config: $10/$25/$100/$500). Click
 *     a pill to set the amount AND advance to step 2 in one tap (per spec
 *     §6.2).
 *   - Custom amount input (`type="number"`) with min/max derived from config.
 *     Custom entry requires the donor to click "Continue" — this prevents
 *     accidental advance while typing.
 *   - Live tabular-nums display of the selected amount per spec §6.3.
 *
 * Validation:
 *   - amount is a finite number > 0
 *   - amount >= config.minAmountCents
 *   - amount <= config.maxAmountCents (if set)
 *
 * Next button is disabled until validation passes. Pill-clicks bypass the
 * Next button entirely (single-tap UX); the custom input requires the
 * explicit click.
 */

import { css, html } from "lit";
import { customElement, query, state } from "lit/decorators.js";

import { sharedStepStyles } from "./shared-styles.js";
import { FlockStepBase } from "./step-base.js";

const CENTS_PER_DOLLAR = 100;

export function dollarsToCents(dollars: number): number {
	if (!Number.isFinite(dollars)) return Number.NaN;
	return Math.round(dollars * CENTS_PER_DOLLAR);
}

export function centsToDollarString(cents: number): string {
	const dollars = cents / CENTS_PER_DOLLAR;
	return dollars.toLocaleString("en-US", {
		minimumFractionDigits: 0,
		maximumFractionDigits: 0,
	});
}

export function formatCentsCurrency(cents: number): string {
	return new Intl.NumberFormat("en-US", {
		style: "currency",
		currency: "USD",
	}).format(cents / CENTS_PER_DOLLAR);
}

@customElement("flock-step-amount")
export class FlockStepAmount extends FlockStepBase {
	/** Local input shadow — separate from `donationState.amountCents` so the
	 * donor's typing doesn't reset focus on every keystroke. */
	@state()
	private _customAmountInput = "";

	@query('input[type="number"]')
	private _input!: HTMLInputElement;

	static override styles = [
		sharedStepStyles,
		css`
			.pills {
				display: grid;
				grid-template-columns: repeat(2, minmax(0, 1fr));
				gap: 8px;
				margin-bottom: 16px;
			}

			@media (min-width: 480px) {
				.pills {
					grid-template-columns: repeat(4, minmax(0, 1fr));
				}
			}

			.pill {
				min-height: 44px;
				padding: 0 16px;
				border-radius: var(--flock-radius, 12px);
				border: 1px solid var(--flock-border, #e4e4e0);
				background: var(--flock-surface, #fafaf7);
				color: inherit;
				font: inherit;
				font-weight: 600;
				font-variant-numeric: tabular-nums;
				cursor: pointer;
			}

			.pill:hover,
			.pill:focus-visible {
				border-color: var(--flock-primary, #1e3a8a);
				background: var(--flock-surface-muted, #f1f1ec);
				outline: none;
			}

			.pill[data-selected="true"] {
				border-color: var(--flock-primary, #1e3a8a);
				background: var(--flock-primary, #1e3a8a);
				color: var(--flock-primary-foreground, #ffffff);
			}

			.custom-row {
				display: flex;
				gap: 8px;
				align-items: center;
				margin-bottom: 16px;
			}

			.custom-input {
				flex: 1;
				min-height: 44px;
				padding: 0 12px;
				border: 1px solid var(--flock-border, #e4e4e0);
				border-radius: var(--flock-radius, 12px);
				background: var(--flock-surface, #fafaf7);
				color: inherit;
				font: inherit;
				font-variant-numeric: tabular-nums;
			}

			.summary {
				display: flex;
				justify-content: space-between;
				margin: 16px 0;
				font-size: 14px;
			}

			.summary .amount {
				font-weight: 600;
				font-variant-numeric: tabular-nums;
			}

			.actions {
				justify-content: flex-end;
			}
		`,
	];

	override render() {
		const cfg = this.donationConfig;
		const selected = this.donationState?.amountCents ?? null;
		const validation = this._validate();

		return html`
			<h2 class="heading">Choose an amount</h2>
			<div class="pills" role="group" aria-label="Suggested amounts">
				${cfg.suggestedAmountsCents.map((cents) => {
					const isSelected = selected === cents;
					return html`<button
						type="button"
						class="pill"
						data-selected=${isSelected}
						data-cents=${cents}
						@click=${() => this._onPillClick(cents)}
					>
						$${centsToDollarString(cents)}
					</button>`;
				})}
			</div>

			<div class="custom-row">
				<input
					type="number"
					class="custom-input"
					placeholder="Custom amount (USD)"
					min=${cfg.minAmountCents / CENTS_PER_DOLLAR}
					max=${
						cfg.maxAmountCents !== null
							? cfg.maxAmountCents / CENTS_PER_DOLLAR
							: ""
					}
					step="0.01"
					inputmode="decimal"
					.value=${this._customAmountInput}
					aria-label="Custom amount in dollars"
					@input=${this._onCustomInput}
				/>
			</div>

			<div class="summary" aria-live="polite">
				<span>Your gift</span>
				<span class="amount">
					${selected !== null ? formatCentsCurrency(selected) : "$0.00"}
				</span>
			</div>

			<div class="error" data-testid="amount-error">
				${validation.error ?? ""}
			</div>

			<div class="actions">
				<button
					type="button"
					class="button-primary"
					?disabled=${!validation.valid}
					@click=${this._onContinue}
					data-testid="amount-continue"
				>
					Continue
				</button>
			</div>
		`;
	}

	private _onPillClick(cents: number): void {
		this.provider?.setAmount(cents);
		this._customAmountInput = "";
		this._dispatchNext();
	}

	private _onCustomInput = (event: Event): void => {
		const input = event.target as HTMLInputElement;
		this._customAmountInput = input.value;
		const dollars = Number.parseFloat(input.value);
		if (Number.isFinite(dollars)) {
			this.provider?.setAmount(dollarsToCents(dollars));
		} else {
			this.provider?.setAmount(null);
		}
	};

	private _onContinue = (): void => {
		if (!this._validate().valid) return;
		this._dispatchNext();
	};

	/**
	 * Pure validator. Returns `{ valid, error? }` so the template can show
	 * an inline message AND disable the Continue button from one source of
	 * truth.
	 */
	private _validate(): { valid: boolean; error: string | null } {
		const cents = this.donationState?.amountCents ?? null;
		const cfg = this.donationConfig;
		if (cents === null) return { valid: false, error: null };
		if (!Number.isFinite(cents) || Number.isNaN(cents)) {
			return { valid: false, error: "Enter a valid amount." };
		}
		if (cents <= 0) {
			return { valid: false, error: "Amount must be greater than zero." };
		}
		if (cents < cfg.minAmountCents) {
			return {
				valid: false,
				error: `Minimum donation is ${formatCentsCurrency(cfg.minAmountCents)}.`,
			};
		}
		if (cfg.maxAmountCents !== null && cents > cfg.maxAmountCents) {
			return {
				valid: false,
				error: `Maximum donation is ${formatCentsCurrency(cfg.maxAmountCents)}.`,
			};
		}
		return { valid: true, error: null };
	}

	/** Test seam: focus the custom amount input. */
	focusInput(): void {
		this._input?.focus();
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-amount": FlockStepAmount;
	}
}
