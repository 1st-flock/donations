package donationsembed

// EventType is the discriminator carried in a webhook envelope's
// top-level "type" field. The set is closed: a delivery whose type is
// not one of these constants is structurally valid but semantically
// unknown to this SDK release.
type EventType string

// Webhook event-type constants. Add new entries here whenever the
// upstream spec gains a new event; never refer to the literal string
// elsewhere in the SDK.
const (
	EventDonationCreated           EventType = "donation.created"
	EventDonationCompleted         EventType = "donation.completed"
	EventDonationFailed            EventType = "donation.failed"
	EventDonationRefunded          EventType = "donation.refunded"
	EventRecurringActivated        EventType = "recurring.activated"
	EventRecurringPaymentSucceeded EventType = "recurring.payment_succeeded"
	EventRecurringPaymentFailed    EventType = "recurring.payment_failed"
	EventRecurringCancelled        EventType = "recurring.cancelled"
	EventKeyFrozen                 EventType = "key.frozen"
)

// AllEventTypes returns every event type the SDK knows how to dispatch.
// Order matches the upstream spec.
func AllEventTypes() []EventType {
	return []EventType{
		EventDonationCreated,
		EventDonationCompleted,
		EventDonationFailed,
		EventDonationRefunded,
		EventRecurringActivated,
		EventRecurringPaymentSucceeded,
		EventRecurringPaymentFailed,
		EventRecurringCancelled,
		EventKeyFrozen,
	}
}

// PaymentMethodType enumerates the funding-instrument families.
type PaymentMethodType string

const (
	PaymentMethodCard PaymentMethodType = "card"
	PaymentMethodACH  PaymentMethodType = "ach"
)

// DonationStatus enumerates terminal + transitional donation states.
type DonationStatus string

const (
	DonationStatusPending       DonationStatus = "pending"
	DonationStatusCompleted     DonationStatus = "completed"
	DonationStatusFailed        DonationStatus = "failed"
	DonationStatusRefunded      DonationStatus = "refunded"
	DonationStatusPartialRefund DonationStatus = "partial_refund"
)

// RecurringStatus enumerates the lifecycle of a recurring schedule.
type RecurringStatus string

const (
	RecurringStatusActive    RecurringStatus = "active"
	RecurringStatusPaused    RecurringStatus = "paused"
	RecurringStatusCancelled RecurringStatus = "cancelled"
)

// RecurringInterval enumerates the cadence options.
type RecurringInterval string

const (
	RecurringIntervalWeekly  RecurringInterval = "weekly"
	RecurringIntervalMonthly RecurringInterval = "monthly"
	RecurringIntervalAnnual  RecurringInterval = "annual"
)

// PaymentMethod is the funding instrument summary embedded in donation
// records and webhook payloads.
type PaymentMethod struct {
	Type  PaymentMethodType `json:"type"`
	Last4 string            `json:"last4"`
	// Brand is the card brand (e.g. "visa"); nil for ACH.
	Brand *string `json:"brand,omitempty"`
}

// EventDonor is the donor identity block carried in webhook payloads
// (separate from the SDK Donation struct because webhook payloads use
// a nested object instead of flat fields).
type EventDonor struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

// DonationEventFund is the per-fund allocation inside a webhook payload.
// The shape is intentionally narrower than FundAllocation (no fund_name)
// because the webhook stream is meant for downstream ledgers, not display.
type DonationEventFund struct {
	FundID      string `json:"fund_id"`
	AmountCents int64  `json:"amount_cents"`
}

// DonationEventObject is the data.object payload for donation.completed,
// donation.failed, and the donation child of recurring.* events.
type DonationEventObject struct {
	ID                     string              `json:"id"`
	ConfirmationID         string              `json:"confirmation_id"`
	Donor                  EventDonor          `json:"donor"`
	GrossAmountCents       int64               `json:"gross_amount_cents"`
	FeeAmountCents         int64               `json:"fee_amount_cents"`
	NetAmountCents         int64               `json:"net_amount_cents"`
	PaymentMethod          PaymentMethod       `json:"payment_method"`
	ProcessorTransactionID *string             `json:"processor_transaction_id,omitempty"`
	Status                 DonationStatus      `json:"status"`
	CreatedAt              *string             `json:"created_at,omitempty"`
	Funds                  []DonationEventFund `json:"funds,omitempty"`
}

// DonationCreatedEventObject is the data.object payload for the
// donation.created event. It reflects the SESSION (no donation row exists
// yet); correlate to the eventual donation.completed via the donation ID
// returned by /sessions/{id}/confirm.
type DonationCreatedEventObject struct {
	SessionID      string   `json:"session_id"`
	OrganizationID string   `json:"organization_id"`
	AmountCents    *int64   `json:"amount_cents,omitempty"`
	FundIDs        []string `json:"fund_ids,omitempty"`
}

// DonationRefundedEventObject is the data.object payload for the
// donation.refunded event. Adds refund_amount_cents and
// refund_transaction_id on top of the donation event shape.
type DonationRefundedEventObject struct {
	DonationEventObject
	RefundAmountCents   int64   `json:"refund_amount_cents"`
	RefundTransactionID *string `json:"refund_transaction_id,omitempty"`
}

// RecurringEventObject is the data.object payload for the recurring.*
// events that carry a schedule (activated / payment_succeeded /
// payment_failed). recurring.cancelled uses RecurringCancelledEventObject.
type RecurringEventObject struct {
	ID                      string            `json:"id"`
	Donor                   EventDonor        `json:"donor"`
	AmountCents             int64             `json:"amount_cents"`
	Interval                RecurringInterval `json:"interval"`
	IntervalCount           int               `json:"interval_count"`
	Status                  RecurringStatus   `json:"status"`
	ProcessorSubscriptionID *string           `json:"processor_subscription_id,omitempty"`
	CreatedAt               *string           `json:"created_at,omitempty"`
}

// RecurringCancelledEventObject is the data.object payload for
// recurring.cancelled. The narrow shape mirrors the upstream contract:
// only the IDs needed to correlate the cancellation downstream.
type RecurringCancelledEventObject struct {
	RecurringID             string  `json:"recurring_id"`
	ProcessorSubscriptionID *string `json:"processor_subscription_id,omitempty"`
}

// KeyFrozenReason is the closed set of reasons automatic protection may
// freeze a key pair. Currently a single value but typed for future-proofing.
type KeyFrozenReason string

// KeyFrozenReasonCardTesting is the only reason in v1.0.
const KeyFrozenReasonCardTesting KeyFrozenReason = "card_testing_detected"

// KeyFrozenData is the data.object payload for the key.frozen event.
type KeyFrozenData struct {
	KeyPairID          string          `json:"key_pair_id"`
	PKPrefix           string          `json:"pk_prefix"`
	Reason             KeyFrozenReason `json:"reason"`
	DeclineCountWindow int             `json:"decline_count_window,omitempty"`
	WindowSeconds      int             `json:"window_seconds,omitempty"`
	FrozenAt           string          `json:"frozen_at"`
}
