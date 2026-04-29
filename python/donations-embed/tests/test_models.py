"""Pydantic model tests — discriminated union round-trips + schema mirror checks."""

from __future__ import annotations

import json
from uuid import UUID

import pytest
from pydantic import TypeAdapter
from pydantic import ValidationError as PydanticValidationError

from donations_embed import (
    Donation,
    DonationCompletedEvent,
    DonationCreatedEvent,
    DonationFailedEvent,
    DonationListResponse,
    DonationRefundedEvent,
    KeyFrozenEvent,
    Recurring,
    RecurringActivatedEvent,
    RecurringCancelledEvent,
    RecurringCancelResponse,
    RecurringListResponse,
    RecurringPaymentFailedEvent,
    RecurringPaymentSucceededEvent,
    RefundRequest,
    RefundResponse,
    WebhookEvent,
    WebhookTestRequest,
    WebhookTestResponse,
)
from tests.fixtures.webhook_events import (
    ALL_EVENTS,
    DONATION_COMPLETED,
    DONATION_CREATED,
    DONATION_FAILED,
    DONATION_REFUNDED,
    KEY_FROZEN,
    RECURRING_ACTIVATED,
    RECURRING_CANCELLED,
    RECURRING_PAYMENT_FAILED,
    RECURRING_PAYMENT_SUCCEEDED,
)

_ADAPTER: TypeAdapter[WebhookEvent] = TypeAdapter(WebhookEvent)

EVENT_TYPE_TO_CLASS = {
    "donation.created": DonationCreatedEvent,
    "donation.completed": DonationCompletedEvent,
    "donation.failed": DonationFailedEvent,
    "donation.refunded": DonationRefundedEvent,
    "recurring.activated": RecurringActivatedEvent,
    "recurring.payment_succeeded": RecurringPaymentSucceededEvent,
    "recurring.payment_failed": RecurringPaymentFailedEvent,
    "recurring.cancelled": RecurringCancelledEvent,
    "key.frozen": KeyFrozenEvent,
}


# ----------------------------------------------------- discriminated union dispatch

@pytest.mark.parametrize(
    ("payload", "expected_cls"),
    [
        (DONATION_CREATED, DonationCreatedEvent),
        (DONATION_COMPLETED, DonationCompletedEvent),
        (DONATION_FAILED, DonationFailedEvent),
        (DONATION_REFUNDED, DonationRefundedEvent),
        (RECURRING_ACTIVATED, RecurringActivatedEvent),
        (RECURRING_PAYMENT_SUCCEEDED, RecurringPaymentSucceededEvent),
        (RECURRING_PAYMENT_FAILED, RecurringPaymentFailedEvent),
        (RECURRING_CANCELLED, RecurringCancelledEvent),
        (KEY_FROZEN, KeyFrozenEvent),
    ],
)
def test_webhook_event_discriminator_dispatches_to_concrete_class(
    payload: dict[str, object], expected_cls: type[object]
) -> None:
    event = _ADAPTER.validate_python(payload)
    assert isinstance(event, expected_cls)


@pytest.mark.parametrize("event_type", list(ALL_EVENTS.keys()))
def test_webhook_event_round_trip_json(event_type: str) -> None:
    """Serialize → deserialize → re-serialize should be lossless."""
    payload = ALL_EVENTS[event_type]
    event = _ADAPTER.validate_python(payload)

    dumped = event.model_dump(mode="json")
    re_parsed = _ADAPTER.validate_python(dumped)
    assert type(re_parsed) is EVENT_TYPE_TO_CLASS[event_type]
    assert re_parsed.model_dump(mode="json") == dumped


def test_webhook_event_dispatch_rejects_unknown_type() -> None:
    bogus = {
        "id": "evt_x",
        "type": "donation.future_event",
        "created": 1717881425,
        "live_mode": True,
        "data": {"object": {}},
    }
    with pytest.raises(PydanticValidationError):
        _ADAPTER.validate_python(bogus)


def test_webhook_event_dispatch_rejects_missing_discriminator() -> None:
    no_type = {
        "id": "evt_x",
        "created": 1717881425,
        "live_mode": True,
        "data": {"object": {}},
    }
    with pytest.raises(PydanticValidationError):
        _ADAPTER.validate_python(no_type)


def test_webhook_event_dispatch_rejects_data_object_mismatch() -> None:
    """A donation.completed event with a session-shaped object must fail."""
    bad = dict(DONATION_COMPLETED)
    bad["data"] = {"object": {"session_id": "x", "organization_id": "y"}}
    with pytest.raises(PydanticValidationError):
        _ADAPTER.validate_python(bad)


# ---------------------------------------------------------------------- donations

def test_donation_round_trip() -> None:
    raw = {
        "id": "8a1b9c4d-1234-4321-9abc-def012345678",
        "confirmation_id": "don_8a1b9c4d",
        "donor_name": "Sam Donor",
        "donor_email": "sam@example.com",
        "gross_amount_cents": 5175,
        "fee_amount_cents": 175,
        "net_amount_cents": 5000,
        "payment_method_type": "card",
        "payment_method_last4": "4242",
        "payment_method_brand": "visa",
        "funds": [
            {
                "fund_id": "6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001",
                "fund_name": "General",
                "amount_cents": 5000,
            }
        ],
        "recurring_id": None,
        "refunded_amount_cents": 0,
        "status": "completed",
        "test_mode": False,
        "created_at": "2026-04-25T18:30:25Z",
    }
    donation = Donation.model_validate(raw)
    assert donation.id == UUID("8a1b9c4d-1234-4321-9abc-def012345678")
    assert donation.payment_method_type == "card"
    assert donation.funds[0].fund_name == "General"
    re_dumped = donation.model_dump(mode="json")
    assert Donation.model_validate(re_dumped) == donation


def test_donation_list_response_round_trip() -> None:
    raw = {
        "donations": [
            {
                "id": "8a1b9c4d-1234-4321-9abc-def012345678",
                "confirmation_id": "don_x",
                "donor_name": "A",
                "donor_email": "a@x",
                "gross_amount_cents": 1000,
                "fee_amount_cents": 0,
                "net_amount_cents": 1000,
                "payment_method_type": "ach",
                "payment_method_last4": "1234",
                "payment_method_brand": None,
                "funds": [],
                "recurring_id": None,
                "refunded_amount_cents": 0,
                "status": "completed",
                "test_mode": True,
                "created_at": "2026-04-25T18:30:25Z",
            }
        ],
        "next_cursor": "opaque-cursor-token",
    }
    parsed = DonationListResponse.model_validate(raw)
    assert len(parsed.donations) == 1
    assert parsed.next_cursor == "opaque-cursor-token"


def test_donation_rejects_extra_fields() -> None:
    raw = {
        "id": "8a1b9c4d-1234-4321-9abc-def012345678",
        "confirmation_id": "x",
        "donor_name": "A",
        "donor_email": "a@x",
        "gross_amount_cents": 1,
        "fee_amount_cents": 0,
        "net_amount_cents": 1,
        "payment_method_type": "card",
        "payment_method_last4": "0000",
        "funds": [],
        "refunded_amount_cents": 0,
        "status": "completed",
        "test_mode": False,
        "created_at": "2026-04-25T18:30:25Z",
        "ghost_field": "should_be_rejected",
    }
    with pytest.raises(PydanticValidationError):
        Donation.model_validate(raw)


def test_donation_negative_amount_rejected() -> None:
    raw = {
        "id": "8a1b9c4d-1234-4321-9abc-def012345678",
        "confirmation_id": "x",
        "donor_name": "A",
        "donor_email": "a@x",
        "gross_amount_cents": -1,
        "fee_amount_cents": 0,
        "net_amount_cents": 1,
        "payment_method_type": "card",
        "payment_method_last4": "0000",
        "funds": [],
        "refunded_amount_cents": 0,
        "status": "completed",
        "test_mode": False,
        "created_at": "2026-04-25T18:30:25Z",
    }
    with pytest.raises(PydanticValidationError):
        Donation.model_validate(raw)


# ----------------------------------------------------------------- refund request

def test_refund_request_dump_excludes_none() -> None:
    req = RefundRequest()
    dumped = req.model_dump(exclude_none=True)
    assert dumped == {}


def test_refund_request_dump_includes_set_fields() -> None:
    req = RefundRequest(amount_cents=500, reason="adjustment")
    assert req.model_dump() == {"amount_cents": 500, "reason": "adjustment"}


def test_refund_request_amount_must_be_positive() -> None:
    with pytest.raises(PydanticValidationError):
        RefundRequest(amount_cents=0)


def test_refund_request_reason_max_length() -> None:
    with pytest.raises(PydanticValidationError):
        RefundRequest(reason="x" * 501)


def test_refund_response_round_trip() -> None:
    raw = {
        "donation_id": "8a1b9c4d-1234-4321-9abc-def012345678",
        "refund_amount_cents": 1000,
        "refunded_at": "2026-04-25T18:35:00Z",
        "processor_refund_id": "ref_8a1b9c4d",
    }
    parsed = RefundResponse.model_validate(raw)
    assert parsed.refund_amount_cents == 1000
    assert parsed.processor_refund_id == "ref_8a1b9c4d"


# ---------------------------------------------------------------------- recurring

def test_recurring_round_trip() -> None:
    raw = {
        "id": "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
        "donor_name": "Sam Donor",
        "donor_email": "sam@example.com",
        "amount_cents": 25000,
        "interval": "monthly",
        "interval_count": 1,
        "status": "active",
        "next_charge_date": "2026-05-25",
        "created_at": "2026-04-25T18:30:25Z",
    }
    parsed = Recurring.model_validate(raw)
    assert parsed.interval == "monthly"
    assert parsed.status == "active"


def test_recurring_list_response_round_trip() -> None:
    raw = {
        "recurring": [],
        "next_cursor": None,
    }
    parsed = RecurringListResponse.model_validate(raw)
    assert parsed.recurring == []
    assert parsed.next_cursor is None


def test_recurring_cancel_response_default_already_cancelled_false() -> None:
    raw = {
        "id": "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
        "status": "cancelled",
    }
    parsed = RecurringCancelResponse.model_validate(raw)
    assert parsed.already_cancelled is False


def test_recurring_cancel_response_idempotent_replay() -> None:
    raw = {
        "id": "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
        "status": "cancelled",
        "already_cancelled": True,
    }
    parsed = RecurringCancelResponse.model_validate(raw)
    assert parsed.already_cancelled is True


def test_recurring_invalid_interval_rejected() -> None:
    raw = {
        "id": "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
        "donor_name": "A",
        "donor_email": "a@x",
        "amount_cents": 0,
        "interval": "every_thursday",
        "interval_count": 1,
        "status": "active",
        "created_at": "2026-04-25T18:30:25Z",
    }
    with pytest.raises(PydanticValidationError):
        Recurring.model_validate(raw)


# ------------------------------------------------------------------- webhook test

def test_webhook_test_request_default_to_donation_completed() -> None:
    req = WebhookTestRequest(event_type="donation.completed")
    assert req.event_type == "donation.completed"


def test_webhook_test_request_rejects_key_frozen() -> None:
    """``key.frozen`` is excluded from the synthetic surface in the spec."""
    with pytest.raises(PydanticValidationError):
        WebhookTestRequest(event_type="key.frozen")  # type: ignore[arg-type]


def test_webhook_test_response_round_trip() -> None:
    raw = {"event_id": "evt_test_a1b2c3d4e5f6", "queued": True}
    parsed = WebhookTestResponse.model_validate(raw)
    assert parsed.queued is True
    assert parsed.event_id == "evt_test_a1b2c3d4e5f6"


# ------------------------------------------------------------- json input pathway

def test_webhook_event_validate_json_string() -> None:
    """Pydantic's TypeAdapter accepts raw JSON bytes too."""
    raw = json.dumps(DONATION_COMPLETED).encode("utf-8")
    event = _ADAPTER.validate_json(raw)
    assert isinstance(event, DonationCompletedEvent)
