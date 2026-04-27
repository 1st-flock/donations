/**
 * Recurring donation domain models — mirror of OpenAPI `Recurring` schemas.
 */

/** Cadence between charges. Matches OpenAPI `Recurring.interval`. */
export type RecurringInterval = "weekly" | "monthly" | "annual";

/** Lifecycle state of a recurring schedule. */
export type RecurringStatus = "active" | "paused" | "cancelled";

/** A single recurring donation schedule. */
export interface Recurring {
	id: string;
	donor_name: string;
	donor_email: string;
	/** Per-cycle charge amount, in cents (>= 0). */
	amount_cents: number;
	interval: RecurringInterval;
	/** Number of intervals between charges (e.g. 1 = every month). */
	interval_count: number;
	status: RecurringStatus;
	/**
	 * ISO-8601 date (YYYY-MM-DD) of the next scheduled charge; null when
	 * status is not `active`.
	 */
	next_charge_date?: string | null;
	/** ISO-8601 timestamp at which the schedule was created. */
	created_at: string;
}

/** Paginated response from `GET /v1/embed/recurring`. */
export interface RecurringListResponse {
	recurring: Recurring[];
	/** Cursor for the next page; null on the last page. */
	next_cursor?: string | null;
}

/**
 * Result of `POST /v1/embed/recurring/{recurring_id}/cancel`.
 *
 * The `already_cancelled` field is `true` when an idempotent replay
 * against an already-cancelled schedule short-circuits without contacting
 * the gateway again.
 */
export interface RecurringCancelResponse {
	id: string;
	status: "cancelled";
	already_cancelled: boolean;
}
