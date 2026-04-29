/**
 * Donation domain models — TypeScript mirror of OpenAPI `Donation`,
 * `RefundRequest`, and friends. The OpenAPI spec at
 * `donations-embed/openapi.yaml` is the single source of truth for shapes;
 * any drift here is a bug.
 */

/** Lifecycle state of a donation. Matches OpenAPI `Donation.status`. */
export type DonationStatus =
	| "pending"
	| "completed"
	| "failed"
	| "refunded"
	| "partial_refund";

/** Payment instrument used for the donation. */
export type PaymentMethodType = "card" | "ach";

/** One row of a donation's per-fund allocation. */
export interface FundAllocation {
	/** Fund identifier (UUID). */
	fund_id: string;
	/** Human-readable fund label. */
	fund_name: string;
	/** Allocated portion of the donation, in cents (>= 0). */
	amount_cents: number;
}

/** A processed donation row, returned by `GET /v1/embed/donations`. */
export interface Donation {
	/** Server-issued donation ID (UUID). */
	id: string;
	/** Human-readable receipt ID (e.g. `don_8a1b9c4d`). */
	confirmation_id: string;
	donor_name: string;
	donor_email: string;
	/** Total charged including any cover-fees uplift, in cents. */
	gross_amount_cents: number;
	/** Processing fee component of `gross_amount_cents`, in cents. */
	fee_amount_cents: number;
	/** Amount the organization received after fees, in cents. */
	net_amount_cents: number;
	payment_method_type: PaymentMethodType;
	/** Last 4 digits of the card / bank account. */
	payment_method_last4: string;
	/** Card brand (e.g. `visa`); null for ACH. */
	payment_method_brand?: string | null;
	/** Per-fund allocations. */
	funds: FundAllocation[];
	/**
	 * Identifier of the recurring schedule that generated this charge,
	 * if any (UUID). Null for one-time donations.
	 */
	recurring_id?: string | null;
	/**
	 * Cumulative refunded amount; equals `gross_amount_cents` for a full
	 * refund. Defaults to 0 when there has been no refund.
	 */
	refunded_amount_cents: number;
	status: DonationStatus;
	/**
	 * `true` when the row was created via a sandbox key pair (`pk_test_*`
	 * / `sk_test_*`); `false` for live-key rows. Inverse of `live_mode`
	 * on webhook envelopes — a single boolean lets caller code branch on
	 * test vs live without re-deriving environment from the key prefix.
	 */
	test_mode: boolean;
	/** ISO-8601 timestamp at which the donation was created. */
	created_at: string;
}

/** Paginated response from `GET /v1/embed/donations`. */
export interface DonationListResponse {
	donations: Donation[];
	/**
	 * Cursor for the next page; pass back as `cursor` query param. Null on
	 * the last page.
	 */
	next_cursor?: string | null;
}

/** Body of `POST /v1/embed/donations/{donation_id}/refund`. */
export interface RefundRequest {
	/**
	 * Refund amount in cents. Omit (or pass `null` / `undefined`) to
	 * refund the full donation. When supplied, must be >= 1.
	 */
	amount_cents?: number | null;
	/**
	 * Optional internal note attached to the refund record (max 500 chars).
	 */
	reason?: string | null;
}

/** Successful refund result. */
export interface RefundResponse {
	donation_id: string;
	refund_amount_cents: number;
	/** ISO-8601 timestamp at which the refund was issued. */
	refunded_at: string;
	/** Vendor-neutral refund identifier from the payment processor. */
	processor_refund_id: string;
}
