/**
 * `<flock-step-recurring-schedule>` — step 3 of 9. Donor confirms WHEN their
 * recurring gift starts and how often it repeats.
 *
 * UI:
 *   - Native `<input type="date">` for the start date (default today)
 *   - Numeric input for interval count (default 1; "every N <unit>")
 *   - Live "your gift will repeat every N <unit>" preview
 *
 * Auto-skip when frequency is `one-time` OR config.recurringEnabled is
 * false (host attribute `recurring="false"`). Auto-skip uses `_dispatchNext`
 * via firstUpdated.
 */

import { type PropertyValues, css, html } from "lit";
import { customElement, state } from "lit/decorators.js";

import type { DonationFrequency } from "../contexts/donation-context.js";
import { sharedStepStyles } from "./shared-styles.js";
import { FlockStepBase } from "./step-base.js";

/** Units used in the human-readable preview ("every N <unit>"). */
const FREQUENCY_UNITS: Record<DonationFrequency, string> = {
	"one-time": "time",
	weekly: "week",
	biweekly: "two weeks",
	monthly: "month",
	annual: "year",
};

/** Today's date in ISO `YYYY-MM-DD` form. */
export function todayIso(): string {
	const d = new Date();
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

@customElement("flock-step-recurring-schedule")
export class FlockStepRecurringSchedule extends FlockStepBase {
	private _hasInitialized = false;

	/** Local "shadow" of the date input so re-renders don't kill focus. */
	@state()
	private _localDate: string | null = null;

	/** Local interval count. */
	@state()
	private _localInterval = 1;

	/** Validation error string (or null when valid). */
	@state()
	private _error: string | null = null;

	static override styles = [
		sharedStepStyles,
		css`
			.field {
				display: flex;
				flex-direction: column;
				gap: 4px;
				margin-bottom: 16px;
			}

			.field label {
				font-size: 13px;
				font-weight: 500;
			}

			.input {
				font-variant-numeric: tabular-nums;
			}

			.preview {
				font-size: 14px;
				padding: 12px;
				background: var(--flock-surface-muted, #f1f1ec);
				border-radius: 8px;
				margin: 8px 0 16px;
			}
		`,
	];

	override firstUpdated(): void {
		this._maybeInitialize();
	}

	override updated(_changed: PropertyValues): void {
		// State (and so the skip decision) can change after first render —
		// e.g. tests advance the frequency from one-time to monthly. Re-run
		// the initialize check so the step properly hydrates when it becomes
		// applicable.
		this._maybeInitialize();
	}

	private _maybeInitialize(): void {
		if (this._hasInitialized) return;
		// Wait for context to be available before deciding skip vs hydrate.
		if (!this.donationState) return;
		this._hasInitialized = true;
		// Auto-skip when not applicable.
		if (this._shouldSkip()) {
			this._dispatchNext();
			return;
		}
		// Hydrate local fields from state (or sane defaults). We do this in a
		// microtask so the property assignments don't trigger an in-flight
		// update warning from Lit.
		const date = this.donationState.recurringStartDate ?? todayIso();
		const interval = this.donationState.recurringIntervalCount ?? 1;
		queueMicrotask(() => {
			this._localDate = date;
			this._localInterval = interval;
			this._validate();
			this.provider?.setRecurringSchedule(date, interval);
		});
	}

	override render() {
		if (this._shouldSkip()) {
			return html`<div data-skip="true"></div>`;
		}
		const freq = this.donationState?.frequency ?? "monthly";
		const unit = FREQUENCY_UNITS[freq];
		const interval = this._localInterval;
		const previewText =
			interval === 1
				? `Your gift will repeat every ${unit}.`
				: `Your gift will repeat every ${interval} ${unit === "two weeks" ? "two-week period" : `${unit}s`}.`;

		return html`
			<h2 class="heading">When should it start?</h2>
			<div class="field">
				<label for="schedule-date">Start date</label>
				<input
					id="schedule-date"
					type="date"
					class="input"
					.value=${this._localDate ?? ""}
					data-testid="schedule-date"
					@input=${this._onDateInput}
				/>
			</div>
			<div class="field">
				<label for="schedule-interval">Interval (every N ${unit})</label>
				<input
					id="schedule-interval"
					type="number"
					min="1"
					step="1"
					class="input"
					.value=${String(this._localInterval)}
					data-testid="schedule-interval"
					@input=${this._onIntervalInput}
				/>
			</div>

			<div class="preview" aria-live="polite" data-testid="schedule-preview">
				${previewText}
			</div>

			<div class="error" data-testid="schedule-error">${this._error ?? ""}</div>

			<div class="actions">
				<button
					type="button"
					class="button button-secondary"
					data-testid="schedule-prev"
					@click=${this._dispatchPrev}
				>
					Back
				</button>
				<button
					type="button"
					class="button button-primary"
					?disabled=${this._error !== null || this._localDate === null}
					data-testid="schedule-next"
					@click=${this._onContinue}
				>
					Continue
				</button>
			</div>
		`;
	}

	private _onDateInput = (event: Event): void => {
		const input = event.target as HTMLInputElement;
		this._localDate = input.value || null;
		this._validate();
		this.provider?.setRecurringSchedule(this._localDate, this._localInterval);
	};

	private _onIntervalInput = (event: Event): void => {
		const input = event.target as HTMLInputElement;
		const n = Number.parseInt(input.value, 10);
		this._localInterval = Number.isFinite(n) && n >= 1 ? n : 1;
		this._validate();
		this.provider?.setRecurringSchedule(this._localDate, this._localInterval);
	};

	private _onContinue = (): void => {
		this._validate();
		if (this._error) return;
		this._dispatchNext();
	};

	private _validate(): void {
		if (!this._localDate) {
			this._error = "Choose a start date.";
			return;
		}
		if (this._localDate < todayIso()) {
			this._error = "Start date can't be in the past.";
			return;
		}
		this._error = null;
	}

	/** Whether this step should auto-skip (one-time gift OR recurring disabled). */
	private _shouldSkip(): boolean {
		if (!this.donationConfig.recurringEnabled) return true;
		if (this.donationState?.frequency === "one-time") return true;
		return false;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-recurring-schedule": FlockStepRecurringSchedule;
	}
}
