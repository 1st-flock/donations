/**
 * `<flock-step-donor-info>` — step 6 of 9. Donor's identifying information.
 *
 * Required: first name, last name, email.
 * Optional: phone, billing address (collapsed expandable section).
 *
 * Validation:
 *   - first/last/email non-empty (trimmed)
 *   - email matches our local validation regex (HTML5 type=email is permissive)
 *
 * Address fields are stored in `state.donor.address`. We only push them to
 * provider state when the donor expands the address section AND fills at
 * least one field (line1 required if any address field is filled).
 */

import { type PropertyValues, css, html } from "lit";
import { customElement, state } from "lit/decorators.js";

import type { DonorAddress, DonorInfo } from "../contexts/donation-context.js";
import { sharedStepStyles } from "./shared-styles.js";
import { FlockStepBase } from "./step-base.js";

/**
 * Local validation regex. We're intentionally stricter than the HTML5
 * type=email default to catch obvious typos like missing TLDs or @ doubled.
 */
const EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

export function isValidEmail(email: string): boolean {
	const trimmed = email.trim();
	if (trimmed.length === 0) return false;
	return EMAIL_PATTERN.test(trimmed);
}

const EMPTY_ADDRESS: DonorAddress = {
	line1: null,
	line2: null,
	city: null,
	state: null,
	postalCode: null,
	country: null,
};

@customElement("flock-step-donor-info")
export class FlockStepDonorInfo extends FlockStepBase {
	private _hasInitialized = false;

	@state()
	private _addressOpen = false;

	@state()
	private _localAddress: DonorAddress = { ...EMPTY_ADDRESS };

	static override styles = [
		sharedStepStyles,
		css`
			.row {
				display: grid;
				grid-template-columns: 1fr;
				gap: 12px;
				margin-bottom: 12px;
			}

			@media (min-width: 480px) {
				.row.two-col {
					grid-template-columns: 1fr 1fr;
				}
			}

			.field {
				display: flex;
				flex-direction: column;
				gap: 4px;
			}

			.field label {
				font-size: 13px;
				font-weight: 500;
			}

			.input[aria-invalid="true"] {
				border-color: var(--flock-danger, #b91c1c);
			}

			.address-toggle {
				background: transparent;
				border: 0;
				color: var(--flock-primary, #1e3a8a);
				font-weight: 500;
				cursor: pointer;
				padding: 8px 0;
				margin-bottom: 8px;
			}

			.address-section {
				display: flex;
				flex-direction: column;
				gap: 12px;
				padding: 12px;
				background: var(--flock-surface-muted, #f1f1ec);
				border-radius: 8px;
				margin-bottom: 12px;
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
		if (!this.donationState) return;
		this._hasInitialized = true;
		// Hydrate from existing state (in case the donor came back from a
		// later step).
		const existing = this.donationState.donor.address;
		if (existing) {
			this._localAddress = { ...existing };
			this._addressOpen = true;
		}
	}

	override render() {
		const donor = this.donationState?.donor ?? {
			firstName: "",
			lastName: "",
			email: "",
			phone: null,
			address: null,
		};
		const emailError =
			donor.email.length > 0 && !isValidEmail(donor.email)
				? "Enter a valid email address."
				: "";
		const valid = this._isValid();

		return html`
			<h2 class="heading">Your information</h2>

			<div class="row two-col">
				<div class="field">
					<label for="first-name">First name<span aria-hidden="true">*</span></label>
					<input
						id="first-name"
						class="input"
						required
						autocomplete="given-name"
						.value=${donor.firstName}
						data-testid="donor-first"
						@input=${this._onField("firstName")}
					/>
				</div>
				<div class="field">
					<label for="last-name">Last name<span aria-hidden="true">*</span></label>
					<input
						id="last-name"
						class="input"
						required
						autocomplete="family-name"
						.value=${donor.lastName}
						data-testid="donor-last"
						@input=${this._onField("lastName")}
					/>
				</div>
			</div>

			<div class="row">
				<div class="field">
					<label for="email">Email<span aria-hidden="true">*</span></label>
					<input
						id="email"
						class="input"
						type="email"
						required
						autocomplete="email"
						aria-invalid=${emailError.length > 0}
						.value=${donor.email}
						data-testid="donor-email"
						@input=${this._onField("email")}
					/>
					<span class="error" data-testid="donor-email-error">${emailError}</span>
				</div>
			</div>

			<div class="row">
				<div class="field">
					<label for="phone">Phone (optional)</label>
					<input
						id="phone"
						class="input"
						type="tel"
						autocomplete="tel"
						.value=${donor.phone ?? ""}
						data-testid="donor-phone"
						@input=${this._onPhoneInput}
					/>
				</div>
			</div>

			<button
				type="button"
				class="address-toggle"
				aria-expanded=${this._addressOpen}
				data-testid="donor-address-toggle"
				@click=${this._toggleAddress}
			>
				${this._addressOpen ? "Hide" : "Add"} billing address (optional)
			</button>

			<div data-flock-address-wrap>
				${this._addressOpen ? this._renderAddress() : ""}
			</div>

			<div class="actions">
				<button
					type="button"
					class="button button-secondary"
					data-testid="donor-prev"
					@click=${this._dispatchPrev}
				>
					Back
				</button>
				<button
					type="button"
					class="button button-primary"
					?disabled=${!valid}
					data-testid="donor-next"
					@click=${this._onContinue}
				>
					Continue
				</button>
			</div>
		`;
	}

	private _renderAddress() {
		return html`
			<div class="address-section" data-testid="donor-address-section">
				<div class="field">
					<label for="line1">Address line 1</label>
					<input
						id="line1"
						class="input"
						autocomplete="address-line1"
						.value=${this._localAddress.line1 ?? ""}
						data-testid="addr-line1"
						@input=${this._onAddressField("line1")}
					/>
				</div>
				<div class="field">
					<label for="line2">Address line 2</label>
					<input
						id="line2"
						class="input"
						autocomplete="address-line2"
						.value=${this._localAddress.line2 ?? ""}
						data-testid="addr-line2"
						@input=${this._onAddressField("line2")}
					/>
				</div>
				<div class="row two-col">
					<div class="field">
						<label for="city">City</label>
						<input
							id="city"
							class="input"
							autocomplete="address-level2"
							.value=${this._localAddress.city ?? ""}
							data-testid="addr-city"
							@input=${this._onAddressField("city")}
						/>
					</div>
					<div class="field">
						<label for="state">State / Region</label>
						<input
							id="state"
							class="input"
							autocomplete="address-level1"
							.value=${this._localAddress.state ?? ""}
							data-testid="addr-state"
							@input=${this._onAddressField("state")}
						/>
					</div>
				</div>
				<div class="row two-col">
					<div class="field">
						<label for="postal">Postal code</label>
						<input
							id="postal"
							class="input"
							autocomplete="postal-code"
							.value=${this._localAddress.postalCode ?? ""}
							data-testid="addr-postal"
							@input=${this._onAddressField("postalCode")}
						/>
					</div>
					<div class="field">
						<label for="country">Country</label>
						<input
							id="country"
							class="input"
							autocomplete="country-name"
							.value=${this._localAddress.country ?? ""}
							data-testid="addr-country"
							@input=${this._onAddressField("country")}
						/>
					</div>
				</div>
			</div>
		`;
	}

	private _onField(
		key: keyof Pick<DonorInfo, "firstName" | "lastName" | "email">,
	) {
		return (e: Event) => {
			const value = (e.target as HTMLInputElement).value;
			this.provider?.setDonor({ [key]: value });
		};
	}

	private _onPhoneInput = (e: Event): void => {
		const value = (e.target as HTMLInputElement).value;
		this.provider?.setDonor({ phone: value === "" ? null : value });
	};

	private _onAddressField(key: keyof DonorAddress) {
		return (e: Event) => {
			const value = (e.target as HTMLInputElement).value;
			this._localAddress = {
				...this._localAddress,
				[key]: value === "" ? null : value,
			};
			this._pushAddress();
		};
	}

	private _toggleAddress = (): void => {
		this._addressOpen = !this._addressOpen;
		if (!this._addressOpen) {
			// Closing the section discards any in-progress address.
			this._localAddress = { ...EMPTY_ADDRESS };
			this._pushAddress();
		}
	};

	private _pushAddress(): void {
		const hasAny = Object.values(this._localAddress).some((v) => v !== null);
		this.provider?.setDonor({
			address: hasAny ? { ...this._localAddress } : null,
		});
	}

	private _onContinue = (): void => {
		if (this._isValid()) this._dispatchNext();
	};

	private _isValid(): boolean {
		const d = this.donationState?.donor;
		if (!d) return false;
		if (d.firstName.trim().length === 0) return false;
		if (d.lastName.trim().length === 0) return false;
		if (!isValidEmail(d.email)) return false;
		return true;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"flock-step-donor-info": FlockStepDonorInfo;
	}
}
