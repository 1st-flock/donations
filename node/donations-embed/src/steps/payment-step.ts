/**
 * `<flock-step-payment>` — step 7 of 9. Donor selects + tokenizes a payment
 * method.
 *
 * IMPORTANT — vendor visibility rules:
 *   - User-visible labels are "Card" and "Bank Transfer". Never the
 *     vendor names in any rendered text. Internal data attributes, CSS
 *     classes, and `paymentMethod === "ach"` (state shape) are fine.
 *   - The Card tab exposes a `data-flock-card-mount` element wired to the
 *     card tokenization loader. The vendor iframe handles every PAN-touch
 *     interaction; we never read `iframe.contentDocument`.
 *   - The Bank Transfer tab renders a "Connect bank account" button that
 *     opens the bank-link UI and forwards the `(publicToken, accountId)`
 *     pair into the provider state.
 *
 * Tokenization config (publishable key for the card form, link token for
 * the bank-link UI) is supplied by the shell via the `cardTokenizationKey`
 * and `bankLinkToken` properties — the shell pulls them from
 * `/v1/embed/config` and `/v1/embed/sessions` respectively. Tests can
 * leave them unset to skip the vendor-script load entirely.
 *
 * Validation passes when state has either `cardToken` (card) or
 * `bankPublicToken` (bank). Continue button is disabled until a token is
 * present for the active tab.
 */

import { type PropertyValues, css, html } from "lit";
import { customElement, property, state } from "lit/decorators.js";

import type { PaymentMethodKind } from "../contexts/donation-context.js";
import {
	type BankTokenizationHandle,
	loadBankTokenization,
} from "../tokenization/bank-tokenization.js";
import {
	type CardTokenizationHandle,
	loadCardTokenization,
} from "../tokenization/card-tokenization.js";
import { sharedStepStyles } from "./shared-styles.js";
import { FlockStepBase } from "./step-base.js";

@customElement("flock-step-payment")
export class FlockStepPayment extends FlockStepBase {
	private _hasInitialized = false;

	/** Tokenization service public key (from `/v1/embed/config`). */
	@property({ attribute: false })
	cardTokenizationKey: string | null = null;

	/** Bank-link initialization token (from `/v1/embed/sessions` with ach=true). */
	@property({ attribute: false })
	bankLinkToken: string | null = null;

	/**
	 * Optional callback the shell wires up to fetch a fresh `bank_link_token`
	 * the first time the donor opens the Bank Transfer tab. Returns the
	 * token; the step assigns it to `bankLinkToken` and proceeds.
	 */
	@property({ attribute: false })
	requestBankLinkToken: (() => Promise<string>) | null = null;

	private _cardHandle: CardTokenizationHandle | null = null;
	private _bankHandle: BankTokenizationHandle | null = null;

	/** Currently active tab. Backed by state.paymentMethod when set, else "card". */
	@state()
	private _activeTab: PaymentMethodKind = "card";

	static override styles = [
		sharedStepStyles,
		css`
			.tabs {
				display: flex;
				gap: 4px;
				padding: 4px;
				background: var(--flock-surface-muted, #f1f1ec);
				border-radius: var(--flock-radius, 12px);
				margin-bottom: 16px;
			}

			.tab {
				flex: 1;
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

			.tab[aria-selected="true"] {
				background: var(--flock-card, #ffffff);
				color: var(--flock-primary, #1e3a8a);
				font-weight: 600;
				box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
			}

			.panel {
				min-height: 200px;
				padding: 24px;
				border: 1px solid var(--flock-border, #e4e4e0);
				border-radius: var(--flock-radius, 12px);
				margin-bottom: 16px;
				background: var(--flock-surface, #fafaf7);
			}

			.card-mount {
				min-height: 160px;
				background: rgba(15, 23, 42, 0.04);
				border-radius: 8px;
				display: flex;
				align-items: center;
				justify-content: center;
				color: var(--flock-surface-muted-foreground, #475569);
				font-size: 13px;
			}

			.bank-status {
				display: flex;
				flex-direction: column;
				align-items: center;
				gap: 12px;
				text-align: center;
				padding: 24px;
			}

			.bank-button {
				min-height: 44px;
				padding: 0 24px;
				background: var(--flock-primary, #1e3a8a);
				color: var(--flock-primary-foreground, #ffffff);
				border: none;
				border-radius: var(--flock-radius, 12px);
				font: inherit;
				font-weight: 600;
				cursor: pointer;
			}

			.token-status {
				display: flex;
				align-items: center;
				gap: 8px;
				padding: 8px 12px;
				background: rgba(34, 197, 94, 0.1);
				color: #166534;
				border-radius: 8px;
				font-size: 13px;
				margin-top: 8px;
			}
		`,
	];

	override firstUpdated(): void {
		this._maybeInitialize();
		this._maybeMountCard();
	}

	override updated(_changed: PropertyValues): void {
		this._maybeInitialize();
		this._maybeMountCard();
	}

	override disconnectedCallback(): void {
		this._cardHandle?.destroy();
		this._cardHandle = null;
		this._bankHandle?.destroy();
		this._bankHandle = null;
		super.disconnectedCallback();
	}

	private _maybeInitialize(): void {
		if (this._hasInitialized) return;
		if (!this.donationState) return;
		this._hasInitialized = true;
		// Hydrate active tab from state if donor came back from confirmation.
		if (this.donationState.paymentMethod) {
			this._activeTab = this.donationState.paymentMethod;
		} else {
			// Default selection — push to provider so subsequent steps see it.
			queueMicrotask(() => this.provider?.setPaymentMethod("card"));
		}
	}

	/**
	 * Mount the card tokenization iframe into the `data-flock-card-mount`
	 * element when the Card tab is active and a publishable key is
	 * available. No-op when the key is missing (test mode without a shell)
	 * or when the iframe is already mounted.
	 */
	private _maybeMountCard(): void {
		if (this._activeTab !== "card") return;
		if (this._cardHandle) return;
		if (!this.cardTokenizationKey) return;
		const mount = this.shadowRoot?.querySelector<HTMLElement>(
			"[data-flock-card-mount]",
		);
		if (!mount) return;
		void loadCardTokenization({
			publicKey: this.cardTokenizationKey,
			mountElement: mount,
			onToken: (token) => {
				this.provider?.setCardToken(token);
			},
			onError: (code, message) => {
				this.dispatchEvent(
					new CustomEvent("flock-payment-error", {
						bubbles: true,
						composed: true,
						detail: { code, message, surface: "card" },
					}),
				);
			},
		}).then((handle) => {
			this._cardHandle = handle;
		});
	}

	override render() {
		const cardToken = this.donationState?.cardToken ?? null;
		const bankToken = this.donationState?.bankPublicToken ?? null;
		const activeTab = this._activeTab;
		const tokenForTab = activeTab === "card" ? cardToken : bankToken;
		const valid = tokenForTab !== null && tokenForTab.length > 0;

		return html`
			<h2 class="heading">Payment method</h2>
			<div class="tabs" role="tablist" aria-label="Payment method">
				<button
					type="button"
					role="tab"
					class="tab"
					aria-selected=${activeTab === "card"}
					data-tab="card"
					data-testid="payment-tab-card"
					@click=${() => this._switchTab("card")}
				>
					Card
				</button>
				<button
					type="button"
					role="tab"
					class="tab"
					aria-selected=${activeTab === "ach"}
					data-tab="ach"
					data-testid="payment-tab-bank"
					@click=${() => this._switchTab("ach")}
				>
					Bank Transfer
				</button>
			</div>

			<div data-flock-panel-wrap>
				${activeTab === "card" ? this._renderCardPanel(cardToken) : this._renderBankPanel(bankToken)}
			</div>

			<div class="actions">
				<button
					type="button"
					class="button button-secondary"
					data-testid="payment-prev"
					@click=${this._dispatchPrev}
				>
					Back
				</button>
				<button
					type="button"
					class="button button-primary"
					?disabled=${!valid}
					data-testid="payment-next"
					@click=${this._onContinue}
				>
					Continue
				</button>
			</div>
		`;
	}

	private _renderCardPanel(token: string | null) {
		return html`
			<div class="panel" role="tabpanel" data-testid="payment-panel-card">
				<div
					class="card-mount"
					data-flock-card-mount
					data-testid="card-mount"
				>
					Card details (loading…)
				</div>
				${
					token
						? html`<div
							class="token-status"
							data-testid="card-token-status"
						>Card ready (ending in ${this._mask(token)})</div>`
						: ""
				}
			</div>
		`;
	}

	private _renderBankPanel(token: string | null) {
		return html`
			<div class="panel" role="tabpanel" data-testid="payment-panel-bank">
				<div class="bank-status">
					<button
						type="button"
						class="bank-button"
						data-flock-bank-connect
						data-testid="bank-connect"
						@click=${this._onBankConnectPlaceholder}
					>
						${token ? "Reconnect bank account" : "Connect bank account"}
					</button>
					${
						token
							? html`<div
								class="token-status"
								data-testid="bank-token-status"
							>Bank account connected.</div>`
							: ""
					}
				</div>
			</div>
		`;
	}

	private _switchTab(tab: PaymentMethodKind): void {
		this._activeTab = tab;
		// Push the active method to provider so confirmation/summary reflect it.
		this.provider?.setPaymentMethod(tab);
	}

	private _onContinue = (): void => {
		const tokenForTab =
			this._activeTab === "card"
				? this.donationState?.cardToken
				: this.donationState?.bankPublicToken;
		if (!tokenForTab) return;
		this._dispatchNext();
	};

	/**
	 * Click handler for the bank-connect button. Lazily fetches a
	 * `bank_link_token` (from the shell's `requestBankLinkToken` callback)
	 * and opens the bank-link UI. Subsequent clicks reuse the existing
	 * handle.
	 */
	private _onBankConnectPlaceholder = async (): Promise<void> => {
		// If a handle already exists, just open it.
		if (this._bankHandle) {
			this._bankHandle.open();
			return;
		}
		let token = this.bankLinkToken;
		if (!token && this.requestBankLinkToken) {
			try {
				token = await this.requestBankLinkToken();
				this.bankLinkToken = token;
			} catch {
				this.dispatchEvent(
					new CustomEvent("flock-payment-error", {
						bubbles: true,
						composed: true,
						detail: {
							code: "bank_link_token_failed",
							message: "Bank connect failed to start. Please try again.",
							surface: "bank",
						},
					}),
				);
				return;
			}
		}
		if (!token) return;
		const trigger = this.shadowRoot?.querySelector<HTMLElement>(
			"[data-flock-bank-connect]",
		);
		if (!trigger) return;
		const handle = await loadBankTokenization({
			linkToken: token,
			triggerElement: trigger,
			onSuccess: (publicToken, accountId) => {
				this.provider?.setBankToken(publicToken, accountId);
			},
			onExit: (code, message) => {
				if (!code) return; // clean cancel
				this.dispatchEvent(
					new CustomEvent("flock-payment-error", {
						bubbles: true,
						composed: true,
						detail: { code, message, surface: "bank" },
					}),
				);
			},
		});
		this._bankHandle = handle;
		handle.open();
	};

	/** Mask a token to its last 4 characters for the "ending in …" display. */
	private _mask(token: string): string {
		return token.slice(-4);
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-payment": FlockStepPayment;
	}
}
