/**
 * Webhook event payload models — discriminated union over `type`.
 *
 * Each concrete event extends {@link WebhookEnvelopeBase} (the canonical
 * envelope) and adds a `data` field whose shape varies per event type.
 * {@link WebhookEvent} is the discriminated union of every concrete event,
 * so a `switch (event.type)` block narrows `event.data.object` to the
 * right shape automatically.
 *
 * Example:
 * ```ts
 * import { verifyWebhook } from "@1st-flock/donations-embed-node";
 *
 * const event = verifyWebhook(rawBody, signatureHeader, secret);
 * switch (event.type) {
 *   case "donation.completed":
 *     // event.data.object is DonationEventObject — typed.
 *     enqueueReceipt(event.data.object);
 *     break;
 *   case "donation.refunded":
 *     // event.data.object includes refund_amount_cents.
 *     reverseReceipt(event.data.object);
 *     break;
 * }
 * ```
 */

import type { DonationStatus, PaymentMethodType } from "./donations.js";
import type { RecurringInterval, RecurringStatus } from "./recurring.js";

/** Stable union of every event type emitted by the platform. */
export type WebhookEventType =
	| "donation.created"
	| "donation.completed"
	| "donation.failed"
	| "donation.refunded"
	| "recurring.activated"
	| "recurring.payment_succeeded"
	| "recurring.payment_failed"
	| "recurring.cancelled"
	| "key.frozen";

/** Reason a key pair was automatically frozen by abuse-detection. */
export type KeyFrozenReason = "card_testing_detected";

// ---------------------------------------------------------------------------
// Inline sub-objects shared by multiple event payloads
// ---------------------------------------------------------------------------

/**
 * Donor identity carried inside donation event payloads.
 *
 * Inline subset of the donor model; does not include the address since
 * webhook payloads omit it for compactness.
 */
export interface DonationEventDonor {
	name: string;
	email: string;
}

/** Payment-method snapshot inside a donation event payload. */
export interface EventPaymentMethod {
	type: PaymentMethodType;
	last4: string;
	/** Card brand; null for ACH. */
	brand?: string | null;
}

/** Per-fund allocation inside a donation event payload (no fund name). */
export interface DonationEventFundAllocation {
	fund_id: string;
	amount_cents: number;
}

// ---------------------------------------------------------------------------
// Per-event `data.object` payload shapes
// ---------------------------------------------------------------------------

/** Donation-shaped payload — used by completed / failed events. */
export interface DonationEventObject {
	id: string;
	confirmation_id: string;
	donor: DonationEventDonor;
	gross_amount_cents: number;
	fee_amount_cents: number;
	net_amount_cents: number;
	payment_method: EventPaymentMethod;
	processor_transaction_id?: string | null;
	status: DonationStatus;
	created_at?: string | null;
	funds?: DonationEventFundAllocation[];
}

/** Refund variant — extends donation payload with refund metadata. */
export interface DonationRefundedEventObject extends DonationEventObject {
	refund_amount_cents: number;
	/** Vendor-neutral refund identifier. */
	refund_transaction_id?: string | null;
}

/**
 * Session-shaped payload for the `donation.created` event.
 *
 * Note: at this point there is no donation row yet — the embed has only
 * just opened a session. Correlate to the eventual donation via the
 * `donation_id` returned by `/v1/embed/sessions/{id}/confirm`.
 */
export interface DonationCreatedEventObject {
	session_id: string;
	organization_id: string;
	amount_cents?: number | null;
	fund_ids?: string[];
}

/**
 * Recurring-schedule payload — used by `recurring.activated`,
 * `recurring.payment_succeeded`, `recurring.payment_failed`.
 */
export interface RecurringEventObject {
	id: string;
	donor: DonationEventDonor;
	amount_cents: number;
	interval: RecurringInterval;
	interval_count: number;
	status: RecurringStatus;
	processor_subscription_id?: string | null;
	created_at?: string | null;
}

/** Minimal payload for `recurring.cancelled`. */
export interface RecurringCancelledEventObject {
	recurring_id: string;
	processor_subscription_id?: string | null;
}

/** Payload for `key.frozen` — emitted by automatic protection. */
export interface KeyFrozenEventObject {
	key_pair_id: string;
	/** Truncated prefix of the publishable key (safe to log). */
	pk_prefix: string;
	reason: KeyFrozenReason;
	decline_count_window?: number | null;
	window_seconds?: number | null;
	frozen_at: string;
}

// ---------------------------------------------------------------------------
// Concrete event envelopes (discriminated by `type`)
// ---------------------------------------------------------------------------

/**
 * Fields shared by every webhook event envelope. Mirrors OpenAPI
 * `WebhookEnvelope`; concrete subclasses pin `type` to a literal so the
 * discriminator can route correctly.
 */
export interface WebhookEnvelopeBase {
	/** Globally unique event ID. Echoed in `Flock-Event-Id` for dedup. */
	id: string;
	/** Unix epoch seconds at event creation. */
	created: number;
	/** True for live-mode events; false for test-mode. */
	live_mode: boolean;
}

/** Donor opened the embed and a session was created (no donation row yet). */
export interface DonationCreatedEvent extends WebhookEnvelopeBase {
	type: "donation.created";
	data: { object: DonationCreatedEventObject };
}

/** Donation succeeded. */
export interface DonationCompletedEvent extends WebhookEnvelopeBase {
	type: "donation.completed";
	data: { object: DonationEventObject };
}

/** Donation declined or terminated before completion. */
export interface DonationFailedEvent extends WebhookEnvelopeBase {
	type: "donation.failed";
	data: { object: DonationEventObject };
}

/** Refund (full or partial) succeeded. */
export interface DonationRefundedEvent extends WebhookEnvelopeBase {
	type: "donation.refunded";
	data: { object: DonationRefundedEventObject };
}

/** Recurring schedule created and the first charge succeeded. */
export interface RecurringActivatedEvent extends WebhookEnvelopeBase {
	type: "recurring.activated";
	data: {
		object: RecurringEventObject;
		/** The first underlying charge that activated this schedule. */
		donation?: DonationEventObject | null;
	};
}

/** Per-cycle charge against a recurring schedule succeeded. */
export interface RecurringPaymentSucceededEvent extends WebhookEnvelopeBase {
	type: "recurring.payment_succeeded";
	data: {
		object: RecurringEventObject;
		/** The successful per-cycle charge. */
		donation?: DonationEventObject | null;
	};
}

/** Per-cycle charge against a recurring schedule failed. */
export interface RecurringPaymentFailedEvent extends WebhookEnvelopeBase {
	type: "recurring.payment_failed";
	data: {
		object: RecurringEventObject;
		/** The failed per-cycle charge attempt, if available. */
		donation?: DonationEventObject | null;
	};
}

/** Recurring schedule was cancelled (by customer, donor, or platform). */
export interface RecurringCancelledEvent extends WebhookEnvelopeBase {
	type: "recurring.cancelled";
	data: { object: RecurringCancelledEventObject };
}

/** Key pair was automatically frozen by abuse-detection. */
export interface KeyFrozenEvent extends WebhookEnvelopeBase {
	type: "key.frozen";
	data: { object: KeyFrozenEventObject };
}

/**
 * Discriminated union of every concrete webhook event type.
 *
 * The `type` field acts as a discriminator. A `switch` block on
 * `event.type` narrows `event.data.object` to the correct shape for the
 * branch.
 */
export type WebhookEvent =
	| DonationCreatedEvent
	| DonationCompletedEvent
	| DonationFailedEvent
	| DonationRefundedEvent
	| RecurringActivatedEvent
	| RecurringPaymentSucceededEvent
	| RecurringPaymentFailedEvent
	| RecurringCancelledEvent
	| KeyFrozenEvent;

/** Alias for {@link WebhookEvent} matching the OpenAPI `WebhookEnvelope` name. */
export type WebhookEnvelope = WebhookEvent;

// ---------------------------------------------------------------------------
// Runtime parsing helpers
// ---------------------------------------------------------------------------

/**
 * The set of recognized event-type discriminator strings, exposed for
 * runtime checks (e.g. logging unknown types). Kept in sync with
 * {@link WebhookEventType} by construction.
 */
export const WEBHOOK_EVENT_TYPES: readonly WebhookEventType[] = [
	"donation.created",
	"donation.completed",
	"donation.failed",
	"donation.refunded",
	"recurring.activated",
	"recurring.payment_succeeded",
	"recurring.payment_failed",
	"recurring.cancelled",
	"key.frozen",
] as const;

/**
 * Type guard: returns `true` when `value` is structurally a
 * {@link WebhookEvent} (has the required envelope fields plus a known
 * discriminator and a `data.object` payload).
 *
 * This is intentionally a *shape* check and not a deep schema validation —
 * the discriminated union does not exist at runtime, and we keep the SDK
 * dependency-free (no Zod). Callers that need exhaustive validation can
 * pivot on `event.type` after the guard returns true.
 */
export function isWebhookEvent(value: unknown): value is WebhookEvent {
	if (typeof value !== "object" || value === null) return false;
	const v = value as Record<string, unknown>;
	if (typeof v.id !== "string") return false;
	if (typeof v.created !== "number") return false;
	if (typeof v.live_mode !== "boolean") return false;
	if (typeof v.type !== "string") return false;
	if (!WEBHOOK_EVENT_TYPES.includes(v.type as WebhookEventType)) return false;
	if (typeof v.data !== "object" || v.data === null) return false;
	const data = v.data as Record<string, unknown>;
	if (typeof data.object !== "object" || data.object === null) return false;
	return true;
}
