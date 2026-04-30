/**
 * `donationConfigContext` — read-only configuration view shared with every
 * donor-flow step. The shell (`<flock-donate>`) projects its host-provided
 * attributes (`suggested-amounts`, `min-amount`, `funds`, …) into a single
 * structured object so individual steps don't need their own attribute
 * declarations. Plan 4D will merge `/v1/embed/config` (hub config) into the
 * same shape so steps don't have to know whether a value came from the host
 * or the API.
 *
 * State (`DonationFlowState`) and Config (`DonationFlowConfig`) are split
 * intentionally: state is donor-mutated (amount, donor info, …); config is
 * org-controlled and read-only from the donor's perspective.
 */

import { createContext } from "@lit/context";

import type { DonationFrequency } from "./donation-context.js";

/** Spec-default suggested amounts when neither host nor hub overrides them. */
export const DEFAULT_SUGGESTED_AMOUNTS_CENTS = [1000, 2500, 10000, 50000];

/** Default minimum donation in cents (matches `<flock-donate min-amount=1>`). */
export const DEFAULT_MIN_AMOUNT_CENTS = 100;

/** Allowed-frequency default — every frequency option enabled. */
export const DEFAULT_FREQUENCIES: DonationFrequency[] = [
	"one-time",
	"weekly",
	"biweekly",
	"monthly",
	"annual",
];

/** A single fund the donor can choose from. */
export interface FlockFund {
	id: string;
	name: string;
	description?: string;
}

/** Read-only configuration consumed by every step. */
export interface DonationFlowConfig {
	/** Suggested amount pills, in cents. */
	suggestedAmountsCents: number[];
	/** Minimum allowed amount, in cents. */
	minAmountCents: number;
	/** Maximum allowed amount, in cents (null = unlimited). */
	maxAmountCents: number | null;
	/** Allowed frequencies — empty array means one-time only. */
	frequencies: DonationFrequency[];
	/** Default frequency selection on entry. */
	defaultFrequency: DonationFrequency;
	/** Whether the recurring-schedule step should be shown. */
	recurringEnabled: boolean;
	/** Whether the cover-fees step should be shown. */
	coverFeesEnabled: boolean;
	/** Available funds. `null` = funds picker hidden (donor goes to org default). */
	funds: FlockFund[] | null;
	/** Default fund id (id of one of the funds in `funds`, or null). */
	defaultFundId: string | null;
	/** Where to send donor on success ("inline" | "redirect" | "callback"). */
	successMode: "inline" | "redirect" | "callback";
	/** URL to redirect to when `successMode === "redirect"`. */
	successUrl: string | null;
}

/** Built-in default config. The shell overlays its own values on top. */
export function createDefaultConfig(): DonationFlowConfig {
	return {
		suggestedAmountsCents: [...DEFAULT_SUGGESTED_AMOUNTS_CENTS],
		minAmountCents: DEFAULT_MIN_AMOUNT_CENTS,
		maxAmountCents: null,
		frequencies: [...DEFAULT_FREQUENCIES],
		defaultFrequency: "one-time",
		recurringEnabled: true,
		coverFeesEnabled: true,
		funds: null,
		defaultFundId: null,
		successMode: "inline",
		successUrl: null,
	};
}

export const donationConfigContext = createContext<DonationFlowConfig>(
	"flock-donate-config-context",
);
