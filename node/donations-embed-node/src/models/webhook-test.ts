/**
 * Models for the synthetic-event endpoint `POST /v1/embed/webhooks/test`.
 */

/**
 * The synthetic-event endpoint accepts a subset of the full webhook event
 * types; `key.frozen` is excluded because it is only emitted by the
 * automatic-protection subsystem and cannot meaningfully be replayed on
 * demand.
 */
export type TestableWebhookEventType =
	| "donation.created"
	| "donation.completed"
	| "donation.failed"
	| "donation.refunded"
	| "recurring.activated"
	| "recurring.payment_succeeded"
	| "recurring.payment_failed"
	| "recurring.cancelled";

/** Body of `POST /v1/embed/webhooks/test`. */
export interface WebhookTestRequest {
	/** Which event type to fire as a synthetic delivery. */
	event_type: TestableWebhookEventType;
}

/** Acknowledgment of a queued synthetic event. */
export interface WebhookTestResponse {
	/**
	 * ID of the synthetic event; matches the `Flock-Event-Id` header on
	 * delivery.
	 */
	event_id: string;
	queued: boolean;
}
