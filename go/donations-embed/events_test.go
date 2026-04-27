package donationsembed

import (
	"encoding/json"
	"testing"
)

func TestAllEventTypes_CoversAllConstants(t *testing.T) {
	t.Parallel()
	want := map[EventType]bool{
		EventDonationCreated:           true,
		EventDonationCompleted:         true,
		EventDonationFailed:            true,
		EventDonationRefunded:          true,
		EventRecurringActivated:        true,
		EventRecurringPaymentSucceeded: true,
		EventRecurringPaymentFailed:    true,
		EventRecurringCancelled:        true,
		EventKeyFrozen:                 true,
	}
	for _, et := range AllEventTypes() {
		if !want[et] {
			t.Errorf("unexpected event type %q", et)
		}
		delete(want, et)
	}
	if len(want) != 0 {
		t.Errorf("missing event types: %v", want)
	}
}

func TestEventTypeString_MatchesSpecLiterals(t *testing.T) {
	t.Parallel()
	cases := map[EventType]string{
		EventDonationCreated:           "donation.created",
		EventDonationCompleted:         "donation.completed",
		EventDonationFailed:            "donation.failed",
		EventDonationRefunded:          "donation.refunded",
		EventRecurringActivated:        "recurring.activated",
		EventRecurringPaymentSucceeded: "recurring.payment_succeeded",
		EventRecurringPaymentFailed:    "recurring.payment_failed",
		EventRecurringCancelled:        "recurring.cancelled",
		EventKeyFrozen:                 "key.frozen",
	}
	for got, want := range cases {
		if string(got) != want {
			t.Errorf("EventType(%v) = %q, want %q", got, string(got), want)
		}
	}
}

func TestDonationEventObject_RoundTrip(t *testing.T) {
	t.Parallel()
	brand := "visa"
	txn := "txn_aaaaaaaa"
	created := "2026-04-25T18:30:25Z"
	in := DonationEventObject{
		ID:               "8a1b9c4d-1234-4321-9abc-def012345678",
		ConfirmationID:   "don_8a1b9c4d",
		Donor:            EventDonor{Name: "Sam Donor", Email: "sam@example.com"},
		GrossAmountCents: 5175,
		FeeAmountCents:   175,
		NetAmountCents:   5000,
		PaymentMethod: PaymentMethod{
			Type:  PaymentMethodCard,
			Last4: "4242",
			Brand: &brand,
		},
		ProcessorTransactionID: &txn,
		Status:                 DonationStatusCompleted,
		CreatedAt:              &created,
		Funds: []DonationEventFund{
			{FundID: "6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001", AmountCents: 5000},
		},
	}
	raw, err := json.Marshal(in)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var out DonationEventObject
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if out.ID != in.ID || out.Status != in.Status || out.PaymentMethod.Last4 != "4242" {
		t.Fatalf("round-trip mismatch: %+v", out)
	}
}

func TestDonationCreatedEventObject_OptionalFieldsOmittedWhenNil(t *testing.T) {
	t.Parallel()
	in := DonationCreatedEventObject{
		SessionID:      "4f6d3a36-2a55-4f11-bdc8-2a2a4a95b001",
		OrganizationID: "7c8d9e10-1234-4321-9abc-def012345678",
	}
	raw, err := json.Marshal(in)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	got := string(raw)
	if got != `{"session_id":"4f6d3a36-2a55-4f11-bdc8-2a2a4a95b001","organization_id":"7c8d9e10-1234-4321-9abc-def012345678"}` {
		t.Fatalf("optional fields not omitted: %s", got)
	}
}

func TestDonationRefundedEventObject_EmbedsBaseShape(t *testing.T) {
	t.Parallel()
	refundTxn := "ref_8a1b9c4d"
	in := DonationRefundedEventObject{
		DonationEventObject: DonationEventObject{
			ID:               "8a1b9c4d-1234-4321-9abc-def012345678",
			ConfirmationID:   "don_8a1b9c4d",
			Donor:            EventDonor{Name: "Sam Donor", Email: "sam@example.com"},
			GrossAmountCents: 5175,
			FeeAmountCents:   175,
			NetAmountCents:   5000,
			PaymentMethod:    PaymentMethod{Type: PaymentMethodCard, Last4: "4242"},
			Status:           DonationStatusRefunded,
		},
		RefundAmountCents:   5175,
		RefundTransactionID: &refundTxn,
	}
	raw, err := json.Marshal(in)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var probe map[string]any
	if err := json.Unmarshal(raw, &probe); err != nil {
		t.Fatalf("probe unmarshal: %v", err)
	}
	// Embedded fields must surface at the top level of the JSON object.
	if _, ok := probe["id"]; !ok {
		t.Fatalf("embedded id missing in JSON: %s", raw)
	}
	if probe["refund_amount_cents"].(float64) != 5175 {
		t.Fatalf("refund_amount_cents not encoded as expected: %v", probe["refund_amount_cents"])
	}
}

func TestRecurringEventObject_StatusEnumRoundTrip(t *testing.T) {
	t.Parallel()
	for _, s := range []RecurringStatus{RecurringStatusActive, RecurringStatusPaused, RecurringStatusCancelled} {
		in := RecurringEventObject{
			ID:            "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
			Donor:         EventDonor{Name: "Sam", Email: "sam@example.com"},
			AmountCents:   5000,
			Interval:      RecurringIntervalMonthly,
			IntervalCount: 1,
			Status:        s,
		}
		raw, _ := json.Marshal(in)
		var out RecurringEventObject
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if out.Status != s {
			t.Fatalf("status round-trip: got %q want %q", out.Status, s)
		}
	}
}

func TestKeyFrozenData_Decode(t *testing.T) {
	t.Parallel()
	raw := []byte(`{
		"key_pair_id": "7c8d9e10-1234-4321-9abc-def012345678",
		"pk_prefix": "pk_live_a1b2c3d4",
		"reason": "card_testing_detected",
		"decline_count_window": 47,
		"window_seconds": 60,
		"frozen_at": "2026-04-25T18:35:00Z"
	}`)
	var got KeyFrozenData
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if got.Reason != KeyFrozenReasonCardTesting {
		t.Fatalf("reason: got %q", got.Reason)
	}
	if got.DeclineCountWindow != 47 {
		t.Fatalf("decline_count_window: got %d", got.DeclineCountWindow)
	}
}
