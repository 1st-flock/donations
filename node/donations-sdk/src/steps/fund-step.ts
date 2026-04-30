/**
 * `<flock-step-fund>` — step 4 of 9. Donor picks which fund their gift
 * supports.
 *
 * UI behaviours:
 *   - When `config.funds === null` the step auto-skips (host opted out).
 *   - When 1–5 funds: render a radio list.
 *   - When >5 funds: render a search-filtered radio list (input above).
 *   - Pre-select the configured `defaultFundId` if present in the list.
 *
 * The empty-string `funds=""` host attribute case is mapped by the shell
 * to `config.funds = []`, which we treat the same as auto-skip.
 */

import { type PropertyValues, css, html } from "lit";
import { customElement, state } from "lit/decorators.js";

import type { FlockFund } from "../contexts/config-context.js";
import { sharedStepStyles } from "./shared-styles.js";
import { FlockStepBase } from "./step-base.js";

const SEARCH_THRESHOLD = 5;

@customElement("flock-step-fund")
export class FlockStepFund extends FlockStepBase {
	private _hasInitialized = false;

	@state()
	private _searchQuery = "";

	static override styles = [
		sharedStepStyles,
		css`
			.search {
				width: 100%;
				min-height: 40px;
				padding: 0 12px;
				border: 1px solid var(--flock-border, #e4e4e0);
				border-radius: var(--flock-radius, 12px);
				background: var(--flock-surface, #fafaf7);
				color: inherit;
				font: inherit;
				margin-bottom: 12px;
				box-sizing: border-box;
			}

			.fund-list {
				list-style: none;
				padding: 0;
				margin: 0 0 16px;
				display: flex;
				flex-direction: column;
				gap: 4px;
				max-height: 280px;
				overflow-y: auto;
			}

			.fund-item {
				display: flex;
				align-items: flex-start;
				gap: 12px;
				padding: 12px;
				border: 1px solid var(--flock-border, #e4e4e0);
				border-radius: var(--flock-radius, 12px);
				cursor: pointer;
			}

			.fund-item[data-selected="true"] {
				border-color: var(--flock-primary, #1e3a8a);
				background: rgba(30, 58, 138, 0.04);
			}

			.fund-radio {
				margin-top: 4px;
			}

			.fund-text {
				display: flex;
				flex-direction: column;
				gap: 2px;
			}

			.fund-name {
				font-weight: 600;
			}

			.fund-description {
				font-size: 13px;
				opacity: 0.8;
			}

			.empty {
				padding: 16px;
				text-align: center;
				color: var(--flock-surface-muted-foreground, #475569);
				font-size: 14px;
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
		const funds = this.donationConfig.funds;
		if (funds === null || funds.length === 0) {
			this._dispatchNext();
			return;
		}
		const defaultId = this.donationConfig.defaultFundId;
		if (
			defaultId &&
			!this.donationState?.fundId &&
			funds.some((f) => f.id === defaultId)
		) {
			queueMicrotask(() => this.provider?.setFund(defaultId));
		}
	}

	override render() {
		const funds = this.donationConfig.funds;
		if (funds === null || funds.length === 0) {
			return html`<div data-skip="true"></div>`;
		}

		const showSearch = funds.length > SEARCH_THRESHOLD;
		const filtered = showSearch ? this._filterFunds(funds) : funds;
		const selectedId = this.donationState?.fundId ?? null;

		return html`
			<h2 class="heading">Choose a fund</h2>
			<div data-flock-search-row>
				${
					showSearch
						? html`<input
							type="search"
							class="search"
							placeholder="Search funds..."
							.value=${this._searchQuery}
							aria-label="Search funds"
							data-testid="fund-search"
							@input=${this._onSearchInput}
						/>`
						: ""
				}
			</div>
			<ul
				class="fund-list"
				role="radiogroup"
				aria-label="Available funds"
				data-testid="fund-list"
			>
				${
					filtered.length === 0
						? html`<li class="empty" data-testid="fund-empty">
							No funds match "${this._searchQuery}".
						</li>`
						: filtered.map(
								(fund) => html`<li
								class="fund-item"
								role="radio"
								tabindex="0"
								data-fund-id=${fund.id}
								data-selected=${selectedId === fund.id}
								aria-checked=${selectedId === fund.id}
								@click=${() => this._select(fund.id)}
								@keydown=${(e: KeyboardEvent) => this._onKey(e, fund.id)}
							>
								<input
									type="radio"
									class="fund-radio"
									name="fund"
									value=${fund.id}
									?checked=${selectedId === fund.id}
									tabindex="-1"
									aria-hidden="true"
								/>
								<div class="fund-text">
									<span class="fund-name">${fund.name}</span>
									${
										fund.description
											? html`<span class="fund-description">${fund.description}</span>`
											: ""
									}
								</div>
							</li>`,
							)
				}
			</ul>

			<div class="actions">
				<button
					type="button"
					class="button button-secondary"
					data-testid="fund-prev"
					@click=${this._dispatchPrev}
				>
					Back
				</button>
				<button
					type="button"
					class="button button-primary"
					?disabled=${selectedId === null}
					data-testid="fund-next"
					@click=${this._dispatchNext}
				>
					Continue
				</button>
			</div>
		`;
	}

	private _select(fundId: string): void {
		this.provider?.setFund(fundId);
	}

	private _onKey = (e: KeyboardEvent, fundId: string): void => {
		if (e.key === " " || e.key === "Enter") {
			e.preventDefault();
			this._select(fundId);
		}
	};

	private _onSearchInput = (e: Event): void => {
		this._searchQuery = (e.target as HTMLInputElement).value;
	};

	private _filterFunds(funds: FlockFund[]): FlockFund[] {
		const q = this._searchQuery.trim().toLowerCase();
		if (!q) return funds;
		return funds.filter((f) => {
			if (f.name.toLowerCase().includes(q)) return true;
			if (f.description?.toLowerCase().includes(q)) return true;
			return false;
		});
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-fund": FlockStepFund;
	}
}
