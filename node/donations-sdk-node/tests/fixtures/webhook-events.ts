/**
 * Canonical webhook-event payloads.
 *
 * Stored as both raw byte sequences (for byte-exact signature
 * verification) and parsed dicts (for shape assertions). The byte
 * sequences MUST mirror the equivalent fixtures in
 * `libraries-python-donations-embed/donations-embed/tests/fixtures/webhook_events.py`
 * and
 * `libraries-go-donations-embed/donations-embed/internal/testfixtures/webhook_events.go`
 * so a signature produced by one SDK is verifiable by the others.
 */

import { Buffer } from "node:buffer";

/**
 * Shared signing secret all SDKs use when reproducing fixtures. Fixed
 * 32-byte ASCII string so signature hex digests are deterministic across
 * languages.
 */
export const CANONICAL_SECRET = "whsec_canonical_test_fixture_key";

/**
 * Shared Unix epoch second every fixture is signed at. Fixed to keep
 * generated headers byte-stable.
 */
export const CANONICAL_TIMESTAMP = 1717881425;

// -- Donation fixtures --------------------------------------------------------

export const DONATION_CREATED_BODY = Buffer.from(
	'{"id":"evt_8K2zQ9mPqR4w","type":"donation.created","created":1717881425,"live_mode":true,"data":{"object":{"session_id":"4f6d3a36-2a55-4f11-bdc8-2a2a4a95b001","organization_id":"7c8d9e10-1234-4321-9abc-def012345678","amount_cents":5000,"fund_ids":["6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001"]}}}',
	"utf8",
);

export const DONATION_COMPLETED_BODY = Buffer.from(
	'{"id":"evt_KqR4w8K2zQ9m","type":"donation.completed","created":1717881425,"live_mode":true,"data":{"object":{"id":"8a1b9c4d-1234-4321-9abc-def012345678","confirmation_id":"don_8a1b9c4d","donor":{"name":"Sam Donor","email":"sam@example.com"},"gross_amount_cents":5175,"fee_amount_cents":175,"net_amount_cents":5000,"payment_method":{"type":"card","last4":"4242","brand":"visa"},"processor_transaction_id":"txn_aaaaaaaa","status":"completed","created_at":"2026-04-25T18:30:25Z","funds":[{"fund_id":"6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001","amount_cents":5000}]}}}',
	"utf8",
);

export const DONATION_FAILED_BODY = Buffer.from(
	'{"id":"evt_failed_00001","type":"donation.failed","created":1717881425,"live_mode":true,"data":{"object":{"id":"8a1b9c4d-1234-4321-9abc-def012345679","confirmation_id":"don_failed_001","donor":{"name":"Sam Donor","email":"sam@example.com"},"gross_amount_cents":5000,"fee_amount_cents":0,"net_amount_cents":5000,"payment_method":{"type":"card","last4":"0002","brand":"visa"},"processor_transaction_id":null,"status":"failed","created_at":"2026-04-25T18:30:30Z","funds":[{"fund_id":"6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001","amount_cents":5000}]}}}',
	"utf8",
);

export const DONATION_REFUNDED_BODY = Buffer.from(
	'{"id":"evt_R9mPqR4w8K2z","type":"donation.refunded","created":1717881425,"live_mode":true,"data":{"object":{"id":"8a1b9c4d-1234-4321-9abc-def012345678","confirmation_id":"don_8a1b9c4d","donor":{"name":"Sam Donor","email":"sam@example.com"},"gross_amount_cents":5175,"fee_amount_cents":175,"net_amount_cents":5000,"payment_method":{"type":"card","last4":"4242","brand":"visa"},"processor_transaction_id":"txn_aaaaaaaa","status":"refunded","created_at":"2026-04-25T18:30:25Z","funds":[{"fund_id":"6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001","amount_cents":5000}],"refund_amount_cents":5175,"refund_transaction_id":"ref_8a1b9c4d"}}}',
	"utf8",
);

// -- Recurring fixtures -------------------------------------------------------

export const RECURRING_ACTIVATED_BODY = Buffer.from(
	'{"id":"evt_recur_act_001","type":"recurring.activated","created":1717881425,"live_mode":true,"data":{"object":{"id":"5b2c8e10-1ed0-4f0c-bb8a-1234567890ab","donor":{"name":"Sam Donor","email":"sam@example.com"},"amount_cents":5000,"interval":"monthly","interval_count":1,"status":"active","processor_subscription_id":"sub_xxxxxxxx","created_at":"2026-04-25T18:30:25Z"}}}',
	"utf8",
);

export const RECURRING_PAYMENT_SUCCEEDED_BODY = Buffer.from(
	'{"id":"evt_recur_pay_ok","type":"recurring.payment_succeeded","created":1717881425,"live_mode":true,"data":{"object":{"id":"5b2c8e10-1ed0-4f0c-bb8a-1234567890ab","donor":{"name":"Sam Donor","email":"sam@example.com"},"amount_cents":25000,"interval":"monthly","interval_count":1,"status":"active","processor_subscription_id":"sub_xxxxxxxx","created_at":"2026-04-25T18:30:25Z"}}}',
	"utf8",
);

export const RECURRING_PAYMENT_FAILED_BODY = Buffer.from(
	'{"id":"evt_recur_pay_fail","type":"recurring.payment_failed","created":1717881425,"live_mode":true,"data":{"object":{"id":"5b2c8e10-1ed0-4f0c-bb8a-1234567890ab","donor":{"name":"Sam Donor","email":"sam@example.com"},"amount_cents":25000,"interval":"monthly","interval_count":1,"status":"active","processor_subscription_id":"sub_xxxxxxxx","created_at":"2026-04-25T18:30:25Z"}}}',
	"utf8",
);

export const RECURRING_CANCELLED_BODY = Buffer.from(
	'{"id":"evt_zQ9mPqR4w8K2","type":"recurring.cancelled","created":1717881425,"live_mode":true,"data":{"object":{"recurring_id":"5b2c8e10-1ed0-4f0c-bb8a-1234567890ab","processor_subscription_id":"sub_xxxxxxxx"}}}',
	"utf8",
);

export const KEY_FROZEN_BODY = Buffer.from(
	'{"id":"evt_kf_9mPqR4w8K2zQ","type":"key.frozen","created":1717881425,"live_mode":true,"data":{"object":{"key_pair_id":"7c8d9e10-1234-4321-9abc-def012345678","pk_prefix":"pk_live_a1b2c3d4","reason":"card_testing_detected","decline_count_window":47,"window_seconds":60,"frozen_at":"2026-04-25T18:35:00Z"}}}',
	"utf8",
);

/**
 * All canonical event bodies keyed by event type — used for table-driven
 * cross-SDK contract verification.
 */
export const ALL_FIXTURES: Record<string, Buffer> = {
	"donation.created": DONATION_CREATED_BODY,
	"donation.completed": DONATION_COMPLETED_BODY,
	"donation.failed": DONATION_FAILED_BODY,
	"donation.refunded": DONATION_REFUNDED_BODY,
	"recurring.activated": RECURRING_ACTIVATED_BODY,
	"recurring.payment_succeeded": RECURRING_PAYMENT_SUCCEEDED_BODY,
	"recurring.payment_failed": RECURRING_PAYMENT_FAILED_BODY,
	"recurring.cancelled": RECURRING_CANCELLED_BODY,
	"key.frozen": KEY_FROZEN_BODY,
};
