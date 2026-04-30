/**
 * `<flock-step-confirmation>` — step 8 of 9. Final summary + submit.
 *
 * Renders a single card with:
 *   - Amount + frequency
 *   - Fund (if any)
 *   - Payment method (last4 / "bank account")
 *   - Donor name + email
 * Each row has an "Edit" link that jumps back to its source step via
 * `goToStep`.
 *
 * The "Donate $X" CTA fires `setStatus("submitting")` and dispatches a
 * `flock-donate-submit` event. The shell catches that event, calls the
 * BackendClient, and routes the response back into the provider as
 * `setStatus("succeeded")` + `setConfirmationId(...)` (or `failed` +
 * failure code/message). For tests + standalone usage the confirmation
 * step also accepts a `client` property — when set, the step calls the
 * client directly instead of dispatching the event.
 *
 * No vendor names appear here per spec — the payment-method label is
 * "Card" (with optional last4) or "Bank Transfer" (with optional account
 * mask).
 */

import { css, html } from "lit";
import { customElement, property } from "lit/decorators.js";

import {
	ApiError,
	type BackendClient,
	type ConfirmInput,
	type ConfirmRecurringSchedule,
} from "../api/backend-client.js";
import type { DonationFrequency } from "../contexts/donation-context.js";
import { formatCentsCurrency } from "./amount-step.js";
import { estimateFeeCents } from "./cover-fees-step.js";
import { sharedStepStyles } from "./shared-styles.js";
import { FlockStepBase } from "./step-base.js";

const FREQUENCY_LABELS: Record<DonationFrequency, string> = {
	"one-time": "One-time gift",
	weekly: "Weekly",
	biweekly: "Every 2 weeks",
	monthly: "Monthly",
	annual: "Annual",
};

/**
 * Map the embed's UI frequency identifier to the wire enum used by the
 * `/v1/embed/sessions/:id/confirm` endpoint. The wire shape uses
 * snake_case (`one_time`); the UI uses kebab (`one-time`). Biweekly is
 * not a wire value — it maps to weekly with `interval_count: 2`.
 */
function mapFrequencyToWire(
	f: DonationFrequency,
): "one_time" | "weekly" | "monthly" | "annual" {
	switch (f) {
		case "one-time":
			return "one_time";
		case "biweekly":
			return "weekly";
		case "weekly":
		case "monthly":
		case "annual":
			return f;
	}
}

/** Step indices the "Edit" links jump back to. */
const STEP_AMOUNT = 0;
const STEP_FREQUENCY = 1;
const STEP_FUND = 3;
const STEP_DONOR = 5;
const STEP_PAYMENT = 6;

/**
 * Vendor-neutral, donor-friendly titles per failure code. Keys are the
 * `failureCode` values surfaced by the BackendClient (mirroring the API
 * spec's `error_code` enum). Unknown codes fall back to a generic
 * "Something went wrong" so we never expose raw error strings to donors.
 */
const FAILURE_TITLES: Record<string, string> = {
	card_declined: "Card declined",
	insufficient_funds: "Insufficient funds",
	rate_limited: "Too many attempts",
	service_unavailable: "Service unavailable",
	upstream_unavailable: "Service unavailable",
	validation_error: "Missing information",
	bank_link_token_failed: "Bank connection failed",
	submit_failed: "Something went wrong",
};

const GENERIC_FAILURE_TITLE = "Something went wrong";
const GENERIC_FAILURE_MESSAGE =
	"We couldn't process your gift. Please try again, or use a different payment method.";

@customElement("flock-step-confirmation")
export class FlockStepConfirmation extends FlockStepBase {
	/**
	 * Optional backend client. When set, the step calls
	 * `client.confirmSession(...)` on submit instead of (or in addition to)
	 * dispatching the `flock-donate-submit` event. The shell wires this
	 * automatically; tests can leave it unset and listen for the event.
	 */
	@property({ attribute: false })
	client: BackendClient | null = null;

	static override styles = [
		sharedStepStyles,
		css`
			.summary-card {
				padding: 16px;
				background: var(--flock-surface-muted, #f1f1ec);
				border-radius: var(--flock-radius, 12px);
				margin-bottom: 16px;
			}

			.summary-row {
				display: flex;
				justify-content: space-between;
				align-items: center;
				padding: 8px 0;
				border-bottom: 1px solid var(--flock-border, #e4e4e0);
			}

			.summary-row:last-child {
				border-bottom: none;
			}

			.row-label {
				display: flex;
				flex-direction: column;
				gap: 2px;
			}

			.row-key {
				font-size: 13px;
				color: var(--flock-surface-muted-foreground, #475569);
			}

			.row-value {
				font-weight: 600;
				font-variant-numeric: tabular-nums;
			}

			.edit-link {
				background: transparent;
				border: 0;
				color: var(--flock-primary, #1e3a8a);
				font: inherit;
				font-weight: 500;
				cursor: pointer;
				padding: 6px 8px;
				min-height: 28px;
			}

			.edit-link:hover,
			.edit-link:focus-visible {
				text-decoration: underline;
				outline: none;
			}

			.button-primary {
				min-width: 200px;
			}

			.invalid-warning {
				padding: 12px;
				background: rgba(185, 28, 28, 0.08);
				color: var(--flock-danger, #b91c1c);
				border-radius: 8px;
				font-size: 13px;
				margin-bottom: 16px;
			}
		`,
	];

	override render() {
		const state = this.donationState;
		if (!state) {
			return html`<div data-testid="confirmation-loading">Loading…</div>`;
		}

		const amount = state.amountCents ?? 0;
		const fee = estimateFeeCents(amount, state.paymentMethod);
		const total = state.coverFees ? amount + fee : amount;
		const valid = this._isValid();

		return html`
			<h2 class="heading">Review and donate</h2>
			<div class="summary-card" data-testid="summary-card">
				<div class="summary-row" data-testid="row-amount">
					<div class="row-label">
						<span class="row-key">Amount</span>
						<span class="row-value"
							>${formatCentsCurrency(total)}
							${
								state.frequency !== "one-time"
									? `${FREQUENCY_LABELS[state.frequency].toLowerCase()}`
									: ""
							}</span
						>
					</div>
					<button
						type="button"
						class="edit-link"
						data-testid="edit-amount"
						@click=${() => this._editStep(STEP_AMOUNT)}
					>
						Edit
					</button>
				</div>
				<div class="summary-row" data-testid="row-frequency">
					<div class="row-label">
						<span class="row-key">Frequency</span>
						<span class="row-value">${FREQUENCY_LABELS[state.frequency]}</span>
					</div>
					<button
						type="button"
						class="edit-link"
						data-testid="edit-frequency"
						@click=${() => this._editStep(STEP_FREQUENCY)}
					>
						Edit
					</button>
				</div>
				<div class="summary-row" data-testid="row-fund">
					<div class="row-label">
						<span class="row-key">Fund</span>
						<span class="row-value"
							>${state.fundId ?? "Where most needed"}</span
						>
					</div>
					<button
						type="button"
						class="edit-link"
						data-testid="edit-fund"
						@click=${() => this._editStep(STEP_FUND)}
					>
						Edit
					</button>
				</div>
				<div class="summary-row" data-testid="row-donor">
					<div class="row-label">
						<span class="row-key">Donor</span>
						<span class="row-value"
							>${state.donor.firstName} ${state.donor.lastName}</span
						>
						<span class="row-key">${state.donor.email}</span>
					</div>
					<button
						type="button"
						class="edit-link"
						data-testid="edit-donor"
						@click=${() => this._editStep(STEP_DONOR)}
					>
						Edit
					</button>
				</div>
				<div class="summary-row" data-testid="row-payment">
					<div class="row-label">
						<span class="row-key">Payment method</span>
						<span class="row-value"
							>${this._paymentMethodLabel(state.paymentMethod, state.cardToken)}</span
						>
					</div>
					<button
						type="button"
						class="edit-link"
						data-testid="edit-payment"
						@click=${() => this._editStep(STEP_PAYMENT)}
					>
						Edit
					</button>
				</div>
			</div>

			<div data-flock-validity>
				${
					!valid
						? html`<div class="invalid-warning" data-testid="invalid-warning">
							Some required information is missing. Use the Edit links above
							to complete your gift.
						</div>`
						: ""
				}
			</div>

			<div data-flock-error-slot>
				${
					state.status === "failed"
						? this._renderErrorBanner(state.failureCode, state.failureMessage)
						: ""
				}
			</div>

			<div class="actions">
				<button
					type="button"
					class="button button-secondary"
					data-testid="confirmation-prev"
					@click=${this._dispatchPrev}
				>
					Back
				</button>
				<button
					type="button"
					class="button button-primary"
					?disabled=${!valid || state.status === "submitting"}
					data-testid="confirmation-submit"
					@click=${this._onSubmit}
				>
					${
						state.status === "submitting"
							? "Processing…"
							: `Donate ${formatCentsCurrency(total)}`
					}
				</button>
			</div>
		`;
	}

	private _paymentMethodLabel(
		method: "card" | "ach" | null,
		cardToken: string | null,
	): string {
		if (method === "card") {
			return cardToken ? `Card ending in ${cardToken.slice(-4)}` : "Card";
		}
		if (method === "ach") {
			return "Bank Transfer";
		}
		return "Not selected";
	}

	private _editStep(step: number): void {
		this.provider?.goToStep(step);
	}

	private _onSubmit = (): void => {
		if (!this._isValid()) return;
		this.provider?.setStatus("submitting");
		// Always emit the event so the shell (or any other listener) can
		// react. The shell uses this to call backend confirm; if the host
		// wired its own client onto this step, we ALSO call it here.
		this.dispatchEvent(
			new CustomEvent("flock-donate-submit", {
				bubbles: true,
				composed: true,
				detail: { state: this.donationState },
			}),
		);
		if (this.client && this.donationState?.sessionId) {
			void this._submitToClient();
		}
	};

	private async _submitToClient(): Promise<void> {
		const state = this.donationState;
		if (!state || !this.client || !state.sessionId) return;
		try {
			const input = this._buildConfirmInput();
			if (!input) {
				this.provider?.setStatus("failed", {
					code: "validation_error",
					message:
						"Some required information is missing. Please go back and complete your gift.",
				});
				return;
			}
			const response = await this.client.confirmSession(state.sessionId, input);
			this.provider?.setConfirmationId(response.confirmation_id);
			this.provider?.setStatus("succeeded");
			this.provider?.goToStep(8);
		} catch (err) {
			if (err instanceof ApiError) {
				this.provider?.setStatus("failed", {
					code: err.code,
					message: err.userMessage,
				});
			} else {
				this.provider?.setStatus("failed", {
					code: "submit_failed",
					message: "Something went wrong. Please try again.",
				});
			}
		}
	}

	/** Translate provider state → ConfirmInput body. Returns null when invalid. */
	private _buildConfirmInput(): ConfirmInput | null {
		const s = this.donationState;
		if (!s || s.amountCents === null) return null;
		const amount =
			s.coverFees && s.paymentMethod
				? s.amountCents + estimateFeeCents(s.amountCents, s.paymentMethod)
				: s.amountCents;
		const fundId = s.fundId ?? "";
		const allocations = [{ fund_id: fundId, amount_cents: amount }];
		const frequency = mapFrequencyToWire(s.frequency);
		const donor: ConfirmInput["donor"] = {
			name: `${s.donor.firstName} ${s.donor.lastName}`.trim(),
			email: s.donor.email,
			address: s.donor.address
				? {
						line1: s.donor.address.line1 ?? "",
						line2: s.donor.address.line2,
						city: s.donor.address.city ?? "",
						state: s.donor.address.state ?? "",
						postal_code: s.donor.address.postalCode ?? "",
						country: s.donor.address.country ?? "",
					}
				: null,
		};
		let payment: ConfirmInput["payment"];
		if (s.paymentMethod === "card") {
			if (!s.cardToken) return null;
			payment = { type: "card", card_token: s.cardToken };
		} else if (s.paymentMethod === "ach") {
			if (!s.bankPublicToken || !s.bankAccountId) return null;
			payment = {
				type: "ach",
				bank_public_token: s.bankPublicToken,
				bank_account_id: s.bankAccountId,
			};
		} else {
			return null;
		}
		const input: ConfirmInput = {
			donor,
			allocations,
			frequency,
			cover_fees: s.coverFees,
			payment,
		};
		if (frequency !== "one_time") {
			const schedule: ConfirmRecurringSchedule = {
				interval: frequency,
				interval_count: s.recurringIntervalCount,
				start_date:
					s.recurringStartDate ?? new Date().toISOString().slice(0, 10),
			};
			input.recurring_schedule = schedule;
		}
		return input;
	}

	private _isValid(): boolean {
		const s = this.donationState;
		if (!s) return false;
		if (s.amountCents === null || s.amountCents <= 0) return false;
		if (s.donor.firstName.trim().length === 0) return false;
		if (s.donor.lastName.trim().length === 0) return false;
		if (s.donor.email.trim().length === 0) return false;
		if (s.paymentMethod === "card" && !s.cardToken) return false;
		if (s.paymentMethod === "ach" && !s.bankPublicToken) return false;
		if (s.paymentMethod === null) return false;
		return true;
	}

	/**
	 * Inline error banner shown above the Donate button when a confirm
	 * call has failed. Renders the donor-friendly title (mapped from
	 * failureCode), the user-facing message, and two action buttons:
	 *   - Try again — clears the failure status and re-attempts confirm.
	 *   - Use bank transfer — jumps back to the PaymentStep so the donor
	 *     can pick a different method (label hides if the donor was
	 *     already on ACH).
	 */
	private _renderErrorBanner(
		failureCode: string | null,
		failureMessage: string | null,
	): unknown {
		const title = failureCode
			? (FAILURE_TITLES[failureCode] ?? GENERIC_FAILURE_TITLE)
			: GENERIC_FAILURE_TITLE;
		const message = failureMessage ?? GENERIC_FAILURE_MESSAGE;
		const onAch = this.donationState?.paymentMethod === "ach";
		return html`<div
			class="flock-error-banner"
			role="alert"
			data-testid="confirmation-error-banner"
		>
			<strong data-testid="confirmation-error-title">${title}</strong>
			<p data-testid="confirmation-error-message">${message}</p>
			<div class="flock-error-banner-actions">
				<button
					type="button"
					class="flock-error-banner-action flock-error-banner-action--primary"
					data-testid="confirmation-error-retry"
					@click=${this._onRetry}
				>
					Try again
				</button>
				${
					onAch
						? ""
						: html`<button
							type="button"
							class="flock-error-banner-action"
							data-testid="confirmation-error-switch-method"
							@click=${this._onSwitchPaymentMethod}
						>
							Use bank transfer
						</button>`
				}
			</div>
		</div>`;
	}

	private _onRetry = (): void => {
		// Reset status to draft so the Donate button re-enables and the
		// banner disappears, then re-attempt the submit. If a client is
		// wired (production / e2e), the submit handler kicks off another
		// confirmSession call; otherwise the dispatched event lets the
		// host page or test harness drive the retry.
		this.provider?.setStatus("draft");
		this._onSubmit();
	};

	private _onSwitchPaymentMethod = (): void => {
		// Clear the failure so the donor lands on PaymentStep with a
		// clean slate. The Edit-link flow uses goToStep too; this keeps
		// the same UX behaviour.
		this.provider?.setStatus("draft");
		this.provider?.goToStep(STEP_PAYMENT);
	};
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-confirmation": FlockStepConfirmation;
	}
}
