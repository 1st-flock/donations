/**
 * `<flock-step-success>` — step 9 of 9. Final state after a successful
 * donation. Behaviour depends on `config.successMode`:
 *
 *   - `inline` (default): polished thank-you card showing donor name,
 *     amount, fund, confirmation ID, masked payment-method tail. Includes
 *     a "Make another gift" button that resets state to step 0.
 *
 *   - `redirect`: schedules `window.location.href = ${successUrl}` after a
 *     short delay so the host can attach analytics first. Renders an
 *     interim "Redirecting…" UI.
 *
 *   - `callback`: fires `flock-donation-complete` with the confirmation ID
 *     in detail and renders a minimal "Thank you" card.
 *
 * In all three modes we dispatch `flock-donation-complete` so host pages
 * (Plan 4E analytics, Plan 4D backend webhooks) can react. The redirect
 * happens AFTER the dispatch so listeners run synchronously first.
 */

import { type PropertyValues, css, html } from "lit";
import { customElement } from "lit/decorators.js";

import { formatCentsCurrency } from "./amount-step.js";
import { sharedStepStyles } from "./shared-styles.js";
import { FlockStepBase } from "./step-base.js";

@customElement("flock-step-success")
export class FlockStepSuccess extends FlockStepBase {
	private _hasFiredComplete = false;

	static override styles = [
		sharedStepStyles,
		css`
			.card {
				padding: 24px;
				background: var(--flock-card, #ffffff);
				border: 1px solid var(--flock-border, #e4e4e0);
				border-radius: var(--flock-radius, 12px);
				text-align: center;
				display: flex;
				flex-direction: column;
				align-items: center;
				gap: 12px;
			}

			.icon {
				width: 48px;
				height: 48px;
				border-radius: 50%;
				background: rgba(34, 197, 94, 0.16);
				color: #166534;
				display: flex;
				align-items: center;
				justify-content: center;
				font-size: 24px;
				font-weight: bold;
			}

			.heading {
				font-size: 22px;
				margin: 0;
			}

			.subheading {
				font-size: 14px;
				color: var(--flock-surface-muted-foreground, #475569);
				margin: 0;
			}

			.summary {
				width: 100%;
				padding: 16px;
				background: var(--flock-surface-muted, #f1f1ec);
				border-radius: 8px;
				margin: 12px 0;
				font-size: 14px;
				text-align: left;
				display: flex;
				flex-direction: column;
				gap: 6px;
				font-variant-numeric: tabular-nums;
			}

			.summary-row {
				display: flex;
				justify-content: space-between;
			}

			.confirmation {
				font-size: 12px;
				color: var(--flock-surface-muted-foreground, #475569);
			}

			.button {
				background: var(--flock-primary, #1e3a8a);
				color: var(--flock-primary-foreground, #ffffff);
				border: none;
			}

			.redirect-card {
				text-align: center;
				padding: 32px;
			}
		`,
	];

	override firstUpdated(): void {
		this._maybeFireComplete();
	}

	override updated(_changed: PropertyValues): void {
		this._maybeFireComplete();
	}

	private _maybeFireComplete(): void {
		if (this._hasFiredComplete) return;
		if (!this.donationState) return;
		this._hasFiredComplete = true;
		const detail = {
			confirmationId: this.donationState.confirmationId,
			amountCents: this.donationState.amountCents,
			frequency: this.donationState.frequency,
			fundId: this.donationState.fundId,
			donor: this.donationState.donor,
		};
		this.dispatchEvent(
			new CustomEvent("flock-donation-complete", {
				bubbles: true,
				composed: true,
				detail,
			}),
		);
		// In redirect mode, set a short timeout so listeners run first.
		if (
			this.donationConfig.successMode === "redirect" &&
			this.donationConfig.successUrl
		) {
			const url = this.donationConfig.successUrl;
			const id = this.donationState.confirmationId;
			const target = id
				? `${url}?confirmation_id=${encodeURIComponent(id)}`
				: url;
			setTimeout(() => {
				window.location.href = target;
			}, 100);
		}
	}

	override render() {
		const mode = this.donationConfig.successMode;
		if (mode === "redirect") return this._renderRedirect();
		if (mode === "callback") return this._renderCallback();
		return this._renderInline();
	}

	private _renderInline() {
		const state = this.donationState;
		if (!state) return html``;
		return html`
			<div class="card" data-testid="success-inline">
				<div class="icon" aria-hidden="true">✓</div>
				<h2 class="heading">Thank you, ${state.donor.firstName}!</h2>
				<p class="subheading">
					Your gift was received successfully.
				</p>
				<div class="summary">
					<div class="summary-row">
						<span>Amount</span>
						<span data-testid="success-amount"
							>${
								state.amountCents !== null
									? formatCentsCurrency(state.amountCents)
									: "—"
							}</span
						>
					</div>
					<div class="summary-row">
						<span>Fund</span>
						<span data-testid="success-fund"
							>${state.fundId ?? "Where most needed"}</span
						>
					</div>
					<div class="summary-row">
						<span>Payment method</span>
						<span data-testid="success-method"
							>${this._paymentLabel(state.paymentMethod, state.cardToken)}</span
						>
					</div>
				</div>
				<div class="confirmation" data-testid="success-confirmation">
					${
						state.confirmationId
							? `Confirmation ID: ${state.confirmationId}`
							: ""
					}
				</div>
				<button
					type="button"
					class="button"
					data-testid="success-another"
					@click=${this._onMakeAnother}
				>
					Make another gift
				</button>
			</div>
		`;
	}

	private _renderRedirect() {
		return html`
			<div class="redirect-card" data-testid="success-redirect">
				<div class="icon" aria-hidden="true">✓</div>
				<h2 class="heading">Redirecting…</h2>
				<p class="subheading">Taking you to the confirmation page.</p>
			</div>
		`;
	}

	private _renderCallback() {
		return html`
			<div class="card" data-testid="success-callback">
				<div class="icon" aria-hidden="true">✓</div>
				<h2 class="heading">Thank you!</h2>
			</div>
		`;
	}

	private _paymentLabel(
		method: "card" | "ach" | null,
		cardToken: string | null,
	): string {
		if (method === "card") {
			return cardToken ? `Card ending in ${cardToken.slice(-4)}` : "Card";
		}
		if (method === "ach") return "Bank Transfer";
		return "—";
	}

	private _onMakeAnother = (): void => {
		// Plan 4D wired `reset()` onto the provider, which wipes every
		// donor field (amount, donor info, tokens, sessionId, confirmationId)
		// while preserving the publishable key. This puts the flow back at
		// step 0 with a clean slate.
		this.provider?.reset();
	};
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-success": FlockStepSuccess;
	}
}
