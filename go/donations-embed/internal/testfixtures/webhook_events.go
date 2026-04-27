// Package testfixtures provides canonical webhook event payloads shared
// across the Node, Python, and Go SDKs for cross-SDK contract verification
// in Plan 5F. The byte sequences here MUST mirror the equivalent
// fixtures in the Python SDK's tests/fixtures/webhook_events.py and the
// Node SDK's tests/fixtures/webhook-events.ts so a signature produced by
// one SDK is verifiable by the others.
//
// Each fixture is the EXACT bytes a customer endpoint would receive over
// the wire, including JSON whitespace. Re-marshaling these payloads
// changes their bytes and breaks the signature contract — callers must
// pass them through verifiers as raw bytes.
package testfixtures

// CanonicalSecret is the shared signing secret all SDKs use when
// reproducing fixtures. It is a fixed 32-byte ASCII string so signature
// hex digests are deterministic.
const CanonicalSecret = "whsec_canonical_test_fixture_key"

// CanonicalTimestamp is the shared Unix epoch second every fixture is
// signed at. Fixed to keep generated headers byte-stable.
const CanonicalTimestamp int64 = 1717881425

// DonationCompletedBody is the canonical body for the donation.completed
// fixture. The bytes match the Python and Node fixtures.
var DonationCompletedBody = []byte(`{"id":"evt_KqR4w8K2zQ9m","type":"donation.completed","created":1717881425,"live_mode":true,"data":{"object":{"id":"8a1b9c4d-1234-4321-9abc-def012345678","confirmation_id":"don_8a1b9c4d","donor":{"name":"Sam Donor","email":"sam@example.com"},"gross_amount_cents":5175,"fee_amount_cents":175,"net_amount_cents":5000,"payment_method":{"type":"card","last4":"4242","brand":"visa"},"processor_transaction_id":"txn_aaaaaaaa","status":"completed","created_at":"2026-04-25T18:30:25Z","funds":[{"fund_id":"6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001","amount_cents":5000}]}}}`)

// DonationCreatedBody is the canonical body for the donation.created
// fixture (session-shaped object — no donation row exists yet).
var DonationCreatedBody = []byte(`{"id":"evt_8K2zQ9mPqR4w","type":"donation.created","created":1717881425,"live_mode":true,"data":{"object":{"session_id":"4f6d3a36-2a55-4f11-bdc8-2a2a4a95b001","organization_id":"7c8d9e10-1234-4321-9abc-def012345678","amount_cents":5000,"fund_ids":["6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001"]}}}`)

// DonationRefundedBody is the canonical body for the donation.refunded
// fixture.
var DonationRefundedBody = []byte(`{"id":"evt_R9mPqR4w8K2z","type":"donation.refunded","created":1717881425,"live_mode":true,"data":{"object":{"id":"8a1b9c4d-1234-4321-9abc-def012345678","confirmation_id":"don_8a1b9c4d","donor":{"name":"Sam Donor","email":"sam@example.com"},"gross_amount_cents":5175,"fee_amount_cents":175,"net_amount_cents":5000,"payment_method":{"type":"card","last4":"4242","brand":"visa"},"processor_transaction_id":"txn_aaaaaaaa","status":"refunded","created_at":"2026-04-25T18:30:25Z","funds":[{"fund_id":"6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001","amount_cents":5000}],"refund_amount_cents":5175,"refund_transaction_id":"ref_8a1b9c4d"}}}`)

// RecurringActivatedBody is the canonical body for the recurring.activated
// fixture.
var RecurringActivatedBody = []byte(`{"id":"evt_recur_act_001","type":"recurring.activated","created":1717881425,"live_mode":true,"data":{"object":{"id":"5b2c8e10-1ed0-4f0c-bb8a-1234567890ab","donor":{"name":"Sam Donor","email":"sam@example.com"},"amount_cents":5000,"interval":"monthly","interval_count":1,"status":"active","processor_subscription_id":"sub_xxxxxxxx","created_at":"2026-04-25T18:30:25Z"}}}`)

// RecurringCancelledBody is the canonical body for the recurring.cancelled
// fixture.
var RecurringCancelledBody = []byte(`{"id":"evt_zQ9mPqR4w8K2","type":"recurring.cancelled","created":1717881425,"live_mode":true,"data":{"object":{"recurring_id":"5b2c8e10-1ed0-4f0c-bb8a-1234567890ab","processor_subscription_id":"sub_xxxxxxxx"}}}`)

// KeyFrozenBody is the canonical body for the key.frozen fixture.
var KeyFrozenBody = []byte(`{"id":"evt_kf_9mPqR4w8K2zQ","type":"key.frozen","created":1717881425,"live_mode":true,"data":{"object":{"key_pair_id":"7c8d9e10-1234-4321-9abc-def012345678","pk_prefix":"pk_live_a1b2c3d4","reason":"card_testing_detected","decline_count_window":47,"window_seconds":60,"frozen_at":"2026-04-25T18:35:00Z"}}}`)

// AllFixtures returns every canonical body keyed by its event-type
// string, for table-driven cross-SDK verification.
func AllFixtures() map[string][]byte {
	return map[string][]byte{
		"donation.created":    DonationCreatedBody,
		"donation.completed":  DonationCompletedBody,
		"donation.refunded":   DonationRefundedBody,
		"recurring.activated": RecurringActivatedBody,
		"recurring.cancelled": RecurringCancelledBody,
		"key.frozen":          KeyFrozenBody,
	}
}
