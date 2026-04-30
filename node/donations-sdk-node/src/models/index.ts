/**
 * Public TypeScript models for the Donations Embed SDK.
 *
 * Models are grouped by domain (donations, recurring, webhook events) and
 * re-exported here for convenience. All shapes mirror the OpenAPI schemas
 * defined at `donations-embed/openapi.yaml` — that file is the single
 * source of truth; any drift is a bug.
 */

export type {
	Donation,
	DonationListResponse,
	DonationStatus,
	FundAllocation,
	PaymentMethodType,
	RefundRequest,
	RefundResponse,
} from "./donations.js";

export type {
	Recurring,
	RecurringCancelResponse,
	RecurringInterval,
	RecurringListResponse,
	RecurringStatus,
} from "./recurring.js";

export type {
	TestableWebhookEventType,
	WebhookTestRequest,
	WebhookTestResponse,
} from "./webhook-test.js";

export {
	WEBHOOK_EVENT_TYPES,
	isWebhookEvent,
} from "./events.js";

export type {
	DonationCompletedEvent,
	DonationCreatedEvent,
	DonationCreatedEventObject,
	DonationEventDonor,
	DonationEventFundAllocation,
	DonationEventObject,
	DonationFailedEvent,
	DonationRefundedEvent,
	DonationRefundedEventObject,
	EventPaymentMethod,
	KeyFrozenEvent,
	KeyFrozenEventObject,
	KeyFrozenReason,
	RecurringActivatedEvent,
	RecurringCancelledEvent,
	RecurringCancelledEventObject,
	RecurringEventObject,
	RecurringPaymentFailedEvent,
	RecurringPaymentSucceededEvent,
	WebhookEnvelope,
	WebhookEnvelopeBase,
	WebhookEvent,
	WebhookEventType,
} from "./events.js";
