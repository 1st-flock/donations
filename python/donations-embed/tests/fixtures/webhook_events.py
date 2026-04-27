"""Canonical webhook-event payloads.

Stored as plain dicts so they can be JSON-serialized exactly as the
platform would emit them and re-used by the cross-SDK contract tests
(Plan 5F). When updating, mirror the example values from
``openapi.yaml`` (sections ``webhooks.*`` and ``components.schemas.WebhookEvent_*``)
so the suites do not drift.
"""

from __future__ import annotations

from typing import Any

DONATION_CREATED: dict[str, Any] = {
    "id": "evt_8K2zQ9mPqR4w",
    "type": "donation.created",
    "created": 1717881421,
    "live_mode": True,
    "data": {
        "object": {
            "session_id": "4f6d3a36-2a55-4f11-bdc8-2a2a4a95b001",
            "organization_id": "7c8d9e10-1234-4321-9abc-def012345678",
            "amount_cents": 5000,
            "fund_ids": ["6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001"],
        }
    },
}

DONATION_COMPLETED: dict[str, Any] = {
    "id": "evt_KqR4w8K2zQ9m",
    "type": "donation.completed",
    "created": 1717881425,
    "live_mode": True,
    "data": {
        "object": {
            "id": "8a1b9c4d-1234-4321-9abc-def012345678",
            "confirmation_id": "don_8a1b9c4d",
            "donor": {"name": "Sam Donor", "email": "sam@example.com"},
            "gross_amount_cents": 5175,
            "fee_amount_cents": 175,
            "net_amount_cents": 5000,
            "payment_method": {"type": "card", "last4": "4242", "brand": "visa"},
            "processor_transaction_id": "txn_aaaaaaaa",
            "status": "completed",
            "created_at": "2026-04-25T18:30:25Z",
            "funds": [
                {"fund_id": "6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001", "amount_cents": 5000}
            ],
        }
    },
}

DONATION_FAILED: dict[str, Any] = {
    "id": "evt_failed_00001",
    "type": "donation.failed",
    "created": 1717881430,
    "live_mode": True,
    "data": {
        "object": {
            "id": "8a1b9c4d-1234-4321-9abc-def012345679",
            "confirmation_id": "don_failed_001",
            "donor": {"name": "Sam Donor", "email": "sam@example.com"},
            "gross_amount_cents": 5000,
            "fee_amount_cents": 0,
            "net_amount_cents": 5000,
            "payment_method": {"type": "card", "last4": "0002", "brand": "visa"},
            "processor_transaction_id": None,
            "status": "failed",
            "created_at": "2026-04-25T18:30:30Z",
            "funds": [
                {"fund_id": "6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001", "amount_cents": 5000}
            ],
        }
    },
}

DONATION_REFUNDED: dict[str, Any] = {
    "id": "evt_R9mPqR4w8K2z",
    "type": "donation.refunded",
    "created": 1717881521,
    "live_mode": True,
    "data": {
        "object": {
            "id": "8a1b9c4d-1234-4321-9abc-def012345678",
            "confirmation_id": "don_8a1b9c4d",
            "donor": {"name": "Sam Donor", "email": "sam@example.com"},
            "gross_amount_cents": 5175,
            "fee_amount_cents": 175,
            "net_amount_cents": 5000,
            "payment_method": {"type": "card", "last4": "4242", "brand": "visa"},
            "processor_transaction_id": "txn_aaaaaaaa",
            "status": "refunded",
            "created_at": "2026-04-25T18:30:25Z",
            "funds": [
                {"fund_id": "6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001", "amount_cents": 5000}
            ],
            "refund_amount_cents": 5175,
            "refund_transaction_id": "ref_8a1b9c4d",
        }
    },
}

RECURRING_ACTIVATED: dict[str, Any] = {
    "id": "evt_recurring_act_001",
    "type": "recurring.activated",
    "created": 1717881425,
    "live_mode": True,
    "data": {
        "object": {
            "id": "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
            "donor": {"name": "Sam Donor", "email": "sam@example.com"},
            "amount_cents": 25000,
            "interval": "monthly",
            "interval_count": 1,
            "status": "active",
            "processor_subscription_id": "sub_xxxxxxxx",
            "created_at": "2026-04-25T18:30:25Z",
        },
        "donation": {
            "id": "8a1b9c4d-1234-4321-9abc-def012345680",
            "confirmation_id": "don_first_charge",
            "donor": {"name": "Sam Donor", "email": "sam@example.com"},
            "gross_amount_cents": 25000,
            "fee_amount_cents": 0,
            "net_amount_cents": 25000,
            "payment_method": {"type": "ach", "last4": "9876", "brand": None},
            "processor_transaction_id": "txn_first",
            "status": "completed",
            "created_at": "2026-04-25T18:30:25Z",
            "funds": [
                {"fund_id": "6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001", "amount_cents": 25000}
            ],
        },
    },
}

RECURRING_PAYMENT_SUCCEEDED: dict[str, Any] = {
    "id": "evt_recurring_pay_ok",
    "type": "recurring.payment_succeeded",
    "created": 1720473425,
    "live_mode": True,
    "data": {
        "object": {
            "id": "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
            "donor": {"name": "Sam Donor", "email": "sam@example.com"},
            "amount_cents": 25000,
            "interval": "monthly",
            "interval_count": 1,
            "status": "active",
            "processor_subscription_id": "sub_xxxxxxxx",
            "created_at": "2026-04-25T18:30:25Z",
        },
        "donation": {
            "id": "8a1b9c4d-1234-4321-9abc-def012345681",
            "confirmation_id": "don_recurring_2",
            "donor": {"name": "Sam Donor", "email": "sam@example.com"},
            "gross_amount_cents": 25000,
            "fee_amount_cents": 0,
            "net_amount_cents": 25000,
            "payment_method": {"type": "ach", "last4": "9876", "brand": None},
            "processor_transaction_id": "txn_2",
            "status": "completed",
            "created_at": "2026-05-25T18:30:25Z",
            "funds": [
                {"fund_id": "6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001", "amount_cents": 25000}
            ],
        },
    },
}

RECURRING_PAYMENT_FAILED: dict[str, Any] = {
    "id": "evt_recurring_pay_fail",
    "type": "recurring.payment_failed",
    "created": 1723151825,
    "live_mode": True,
    "data": {
        "object": {
            "id": "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
            "donor": {"name": "Sam Donor", "email": "sam@example.com"},
            "amount_cents": 25000,
            "interval": "monthly",
            "interval_count": 1,
            "status": "active",
            "processor_subscription_id": "sub_xxxxxxxx",
            "created_at": "2026-04-25T18:30:25Z",
        },
        "donation": {
            "id": "8a1b9c4d-1234-4321-9abc-def012345682",
            "confirmation_id": "don_recurring_3",
            "donor": {"name": "Sam Donor", "email": "sam@example.com"},
            "gross_amount_cents": 25000,
            "fee_amount_cents": 0,
            "net_amount_cents": 25000,
            "payment_method": {"type": "ach", "last4": "9876", "brand": None},
            "processor_transaction_id": None,
            "status": "failed",
            "created_at": "2026-06-25T18:30:25Z",
            "funds": [
                {"fund_id": "6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001", "amount_cents": 25000}
            ],
        },
    },
}

RECURRING_CANCELLED: dict[str, Any] = {
    "id": "evt_zQ9mPqR4w8K2",
    "type": "recurring.cancelled",
    "created": 1717881621,
    "live_mode": True,
    "data": {
        "object": {
            "recurring_id": "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
            "processor_subscription_id": "sub_xxxxxxxx",
        }
    },
}

KEY_FROZEN: dict[str, Any] = {
    "id": "evt_kf_9mPqR4w8K2zQ",
    "type": "key.frozen",
    "created": 1717881721,
    "live_mode": True,
    "data": {
        "object": {
            "key_pair_id": "7c8d9e10-1234-4321-9abc-def012345678",
            "pk_prefix": "pk_live_a1b2c3d4",
            "reason": "card_testing_detected",
            "decline_count_window": 50,
            "window_seconds": 60,
            "frozen_at": "2026-04-25T18:35:00Z",
        }
    },
}

ALL_EVENTS: dict[str, dict[str, Any]] = {
    "donation.created": DONATION_CREATED,
    "donation.completed": DONATION_COMPLETED,
    "donation.failed": DONATION_FAILED,
    "donation.refunded": DONATION_REFUNDED,
    "recurring.activated": RECURRING_ACTIVATED,
    "recurring.payment_succeeded": RECURRING_PAYMENT_SUCCEEDED,
    "recurring.payment_failed": RECURRING_PAYMENT_FAILED,
    "recurring.cancelled": RECURRING_CANCELLED,
    "key.frozen": KEY_FROZEN,
}
"""All canonical event fixtures keyed by event type.

Used by the discriminated-union round-trip test and shared with the
cross-SDK contract test suite in Plan 5F.
"""
