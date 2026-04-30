/**
 * `@1st-flock/donations-embed-node` — server-side Node SDK.
 *
 * Public surface:
 *
 * - {@link Client} — typed client for the Customer SDK endpoints
 *   (donations, recurring, webhook test).
 * - {@link verifyWebhook} — synchronous, constant-time HMAC-SHA256
 *   verifier for inbound webhook deliveries that returns a parsed
 *   {@link WebhookEvent}.
 * - {@link idempotencyKey} — convenience generator for `Idempotency-Key`
 *   header values.
 * - Typed request / response / event models.
 * - Typed error hierarchy ({@link ApiError}, {@link AuthError},
 *   {@link RateLimitError}, {@link WebhookSignatureError}, …).
 *
 * Quickstart:
 * ```ts
 * import { Client, verifyWebhook } from "@1st-flock/donations-embed-node";
 *
 * const client = new Client({ apiKey: process.env.FLOCK_SECRET_KEY! });
 * const donation = await client.getDonation("8a1b9c4d-...");
 * const refund = await client.refundDonation(donation.id, { amountCents: 1000 });
 *
 * // In an inbound webhook handler:
 * const event = verifyWebhook(rawBody, request.headers["flock-signature"], secret);
 * ```
 *
 * The verify-only entry point `@1st-flock/donations-embed-node/webhooks`
 * skips the `Client` surface entirely for consumers that only need
 * inbound webhook verification.
 */

export { SDK_VERSION as VERSION } from "./_const.js";
export { idempotencyKey } from "./_idempotency.js";
export {
	type ClientOptions,
	type Environment,
	type IdempotentCallOptions,
	type ListDonationsParams,
	type ListRecurringParams,
	type RefundDonationParams,
	Client,
} from "./client.js";
export type { FetchLike, Logger } from "./_http.js";
export {
	ApiError,
	type ApiErrorInit,
	AuthError,
	BadGatewayError,
	ConflictError,
	DonationsEmbedError,
	ForbiddenError,
	GoneError,
	NotFoundError,
	RateLimitError,
	ServiceUnavailableError,
	ValidationError,
	WebhookError,
	WebhookFormatError,
	WebhookSignatureError,
	WebhookTimestampError,
} from "./errors.js";
export {
	DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
	type VerifyWebhookOptions,
	verifyWebhook,
} from "./webhooks.js";
export {
	WEBHOOK_EVENT_TYPES,
	isWebhookEvent,
} from "./models/events.js";
export type {
	Donation,
	DonationCompletedEvent,
	DonationCreatedEvent,
	DonationCreatedEventObject,
	DonationEventDonor,
	DonationEventFundAllocation,
	DonationEventObject,
	DonationFailedEvent,
	DonationListResponse,
	DonationRefundedEvent,
	DonationRefundedEventObject,
	DonationStatus,
	EventPaymentMethod,
	FundAllocation,
	KeyFrozenEvent,
	KeyFrozenEventObject,
	KeyFrozenReason,
	PaymentMethodType,
	Recurring,
	RecurringActivatedEvent,
	RecurringCancelledEvent,
	RecurringCancelledEventObject,
	RecurringCancelResponse,
	RecurringEventObject,
	RecurringInterval,
	RecurringListResponse,
	RecurringPaymentFailedEvent,
	RecurringPaymentSucceededEvent,
	RecurringStatus,
	RefundRequest,
	RefundResponse,
	TestableWebhookEventType,
	WebhookEnvelope,
	WebhookEnvelopeBase,
	WebhookEvent,
	WebhookEventType,
	WebhookTestRequest,
	WebhookTestResponse,
} from "./models/index.js";
