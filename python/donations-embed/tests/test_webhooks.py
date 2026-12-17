"""Webhook signature verification tests.

These tests are the security-critical surface of the SDK. They cover:

- Golden-path verify against a known-good signature.
- Wrong shared secret.
- Stale timestamp (past + future).
- Tampered body.
- Malformed signature header (missing t=, missing v1=, garbage).
- Multi-secret rotation grace window.
- Cross-check that ``verify_webhook_async`` produces identical results.
- Round-trip of every canonical event fixture under
  :mod:`tests.fixtures.webhook_events` (also used by Plan 5F contract tests).
"""

from __future__ import annotations

import json
import time

import pytest

from donations_embed import (
    DonationCompletedEvent,
    DonationCreatedEvent,
    DonationFailedEvent,
    DonationRefundedEvent,
    KeyFrozenEvent,
    RecurringActivatedEvent,
    RecurringCancelledEvent,
    RecurringPaymentFailedEvent,
    RecurringPaymentSucceededEvent,
    WebhookFormatError,
    WebhookSignatureError,
    WebhookTimestampError,
    verify_webhook,
    verify_webhook_async,
)
from tests.conftest import (
    encode_event,
    make_signature,
    make_signature_multi,
)
from tests.fixtures.webhook_events import (
    ALL_EVENTS,
    DONATION_COMPLETED,
    DONATION_REFUNDED,
)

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


# ---------------------------------------------------------------------- happy

def test_verify_webhook_returns_parsed_event(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    event = verify_webhook(body, header, webhook_secret)

    assert isinstance(event, DonationCompletedEvent)
    assert event.id == "evt_KqR4w8K2zQ9m"
    assert event.live_mode is True
    assert event.data.object.gross_amount_cents == 5175
    assert str(event.data.object.id) == "8a1b9c4d-1234-4321-9abc-def012345678"


def test_verify_webhook_refund_event(webhook_secret: str) -> None:
    body = encode_event(DONATION_REFUNDED)
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    event = verify_webhook(body, header, webhook_secret)

    assert isinstance(event, DonationRefundedEvent)
    assert event.data.object.refund_amount_cents == 5175
    assert event.data.object.refund_transaction_id == "ref_8a1b9c4d"


@pytest.mark.parametrize("event_type", list(ALL_EVENTS.keys()))
def test_verify_webhook_all_event_types(webhook_secret: str, event_type: str) -> None:
    payload = ALL_EVENTS[event_type]
    body = encode_event(payload)
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    event = verify_webhook(body, header, webhook_secret)

    assert isinstance(event, EVENT_TYPE_TO_CLASS[event_type])


def test_verify_webhook_with_explicit_now_succeeds(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = 1_700_000_000
    header = make_signature(webhook_secret, ts, body)

    event = verify_webhook(body, header, webhook_secret, now=ts + 60)
    assert isinstance(event, DonationCompletedEvent)


def test_verify_webhook_within_tolerance_boundary(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = 1_700_000_000
    header = make_signature(webhook_secret, ts, body)

    # 5 minutes minus 1 second is still inside the window.
    event = verify_webhook(body, header, webhook_secret, now=ts + 299)
    assert isinstance(event, DonationCompletedEvent)


def test_verify_webhook_multi_secret_rotation_grace(webhook_secret: str) -> None:
    """During rotation the platform emits two ``v1=`` segments — either secret should verify."""
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    new_secret = "whsec_test_new_after_rotation"
    header = make_signature_multi([new_secret, webhook_secret], ts, body)

    # Old secret still verifies because its segment is in the header.
    event_old = verify_webhook(body, header, webhook_secret)
    assert isinstance(event_old, DonationCompletedEvent)

    # New secret also verifies.
    event_new = verify_webhook(body, header, new_secret)
    assert isinstance(event_new, DonationCompletedEvent)


# ----------------------------------------------------------------- wrong secret

def test_verify_webhook_wrong_secret_raises(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    with pytest.raises(WebhookSignatureError):
        verify_webhook(body, header, "whsec_attacker_supplied_garbage")


# ------------------------------------------------------------- stale timestamps

def test_verify_webhook_stale_in_past_raises(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = 1_700_000_000
    header = make_signature(webhook_secret, ts, body)

    with pytest.raises(WebhookTimestampError):
        verify_webhook(body, header, webhook_secret, now=ts + 301)


def test_verify_webhook_stale_in_future_raises(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = 1_700_000_000
    header = make_signature(webhook_secret, ts, body)

    with pytest.raises(WebhookTimestampError):
        verify_webhook(body, header, webhook_secret, now=ts - 301)


def test_verify_webhook_tolerance_override(webhook_secret: str) -> None:
    """A custom tolerance lets tests + ops override the default."""
    body = encode_event(DONATION_COMPLETED)
    ts = 1_700_000_000
    header = make_signature(webhook_secret, ts, body)

    # 600s offset would normally fail, but with tolerance=900 it passes.
    event = verify_webhook(body, header, webhook_secret, tolerance_seconds=900, now=ts + 600)
    assert isinstance(event, DonationCompletedEvent)


# ------------------------------------------------------------- tampered bodies

def test_verify_webhook_tampered_body_raises(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    tampered = body.replace(b"5175", b"9999")
    assert tampered != body

    with pytest.raises(WebhookSignatureError):
        verify_webhook(tampered, header, webhook_secret)


def test_verify_webhook_truncated_body_raises(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    with pytest.raises(WebhookSignatureError):
        verify_webhook(body[:-5], header, webhook_secret)


# ------------------------------------------------------------ malformed headers

def test_verify_webhook_empty_header_raises(webhook_secret: str) -> None:
    with pytest.raises(WebhookFormatError):
        verify_webhook(encode_event(DONATION_COMPLETED), "", webhook_secret)


def test_verify_webhook_missing_timestamp_raises(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    valid = make_signature(webhook_secret, ts, body)
    # Strip the "t=" portion entirely.
    no_ts = ",".join(p for p in valid.split(",") if not p.startswith("t="))

    with pytest.raises(WebhookFormatError):
        verify_webhook(body, no_ts, webhook_secret)


def test_verify_webhook_missing_v1_raises(webhook_secret: str) -> None:
    with pytest.raises(WebhookFormatError):
        verify_webhook(
            encode_event(DONATION_COMPLETED),
            f"t={int(time.time())}",
            webhook_secret,
        )


def test_verify_webhook_non_integer_timestamp_raises(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    header = "t=not-a-number,v1=ffffffff"

    with pytest.raises(WebhookFormatError):
        verify_webhook(body, header, webhook_secret)


def test_verify_webhook_garbage_header_raises(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    with pytest.raises(WebhookFormatError):
        verify_webhook(body, "this is not a signature header at all", webhook_secret)


def test_verify_webhook_unknown_segment_ignored(webhook_secret: str) -> None:
    """Future ``v2=`` (or stray) segments are tolerated as long as a ``v1=`` matches."""
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    base = make_signature(webhook_secret, ts, body)
    augmented = f"{base},v2=futureschemeplaceholder,extra=ignored"

    event = verify_webhook(body, augmented, webhook_secret)
    assert isinstance(event, DonationCompletedEvent)


# --------------------------------------------------------------- malformed body

def test_verify_webhook_non_json_body_raises_after_signature(webhook_secret: str) -> None:
    """If the signature matches but the body is not JSON, raise WebhookFormatError.

    This exercises the post-verification parsing branch — a properly signed
    but malformed body still fails closed.
    """
    body = b"not-json-at-all"
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    with pytest.raises(WebhookFormatError):
        verify_webhook(body, header, webhook_secret)


def test_verify_webhook_unknown_event_type_raises(webhook_secret: str) -> None:
    body = json.dumps({
        "id": "evt_x",
        "type": "donation.unknown_future_event",
        "created": int(time.time()),
        "live_mode": True,
        "data": {"object": {}},
    }).encode("utf-8")
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    with pytest.raises(WebhookFormatError):
        verify_webhook(body, header, webhook_secret)


# -------------------------------------------------------------------- async API

async def test_verify_webhook_async_matches_sync(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    sync_event = verify_webhook(body, header, webhook_secret)
    async_event = await verify_webhook_async(body, header, webhook_secret)

    assert type(sync_event) is type(async_event)
    assert sync_event.model_dump() == async_event.model_dump()


async def test_verify_webhook_async_raises_on_bad_secret(webhook_secret: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    with pytest.raises(WebhookSignatureError):
        await verify_webhook_async(body, header, "whsec_wrong")


# ------------------------------------------------------------ verifier is constant-time

def test_verify_webhook_uses_compare_digest(monkeypatch: pytest.MonkeyPatch, webhook_secret: str) -> None:
    """Belt-and-suspenders: confirm we go through ``hmac.compare_digest``."""
    import donations_embed.webhooks as webhooks_module

    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    header = make_signature(webhook_secret, ts, body)

    calls: list[tuple[str, str]] = []
    real_compare = webhooks_module.hmac.compare_digest

    def spy(a: str, b: str) -> bool:
        calls.append((a, b))
        return real_compare(a, b)

    monkeypatch.setattr(webhooks_module.hmac, "compare_digest", spy)
    verify_webhook(body, header, webhook_secret)
    assert calls, "compare_digest must be invoked for every verify call"


# ------------------------------------------------------------ secret and digest validation (parity with the Node SDK)

@pytest.mark.parametrize("secret", ["", None, 0, b"whsec_bytes"])
def test_verify_webhook_rejects_an_empty_or_non_string_secret(secret: object) -> None:
    """An empty key makes the HMAC computable by anyone; refuse it outright."""
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    header = make_signature("", ts, body)  # signed with the empty key
    with pytest.raises(WebhookFormatError, match="secret must be a non-empty string"):
        verify_webhook(body, header, secret)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "digest",
    [
        "é" + "0" * 63,  # non-ASCII: hmac.compare_digest would raise TypeError
        "A" * 64,  # upper-case hex
        "0" * 63,  # too short
        "0" * 65,  # too long
        "zz" * 32,  # not hex
        "",
    ],
)
def test_verify_webhook_malformed_digest_is_a_format_error(webhook_secret: str, digest: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    with pytest.raises(WebhookFormatError):
        verify_webhook(body, f"t={ts},v1={digest}", webhook_secret)


@pytest.mark.parametrize(
    "ts_text", ["+{ts}", " {ts}x", "-{ts}", "{ts}_0", "{ts}.0", "1" * 5000, "9" * 400, "\u0661\u0662\u0663"]
)
def test_verify_webhook_timestamp_must_be_plain_digits(webhook_secret: str, ts_text: str) -> None:
    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    good = make_signature(webhook_secret, ts, body)
    digest = good.split("v1=")[1]
    with pytest.raises(WebhookFormatError):
        verify_webhook(body, f"t={ts_text.format(ts=ts)},v1={digest}", webhook_secret)


def test_verify_webhook_compares_every_digest(monkeypatch: pytest.MonkeyPatch, webhook_secret: str) -> None:
    """A match in the first slot does not skip the rest (timing does not say which matched)."""
    import donations_embed.webhooks as webhooks_module

    body = encode_event(DONATION_COMPLETED)
    ts = int(time.time())
    good = make_signature(webhook_secret, ts, body).split("v1=")[1]
    header = f"t={ts},v1={good},v1={'0' * 64},v1={'1' * 64}"
    calls: list[str] = []
    real_compare = webhooks_module.hmac.compare_digest

    def spy(a: str, b: str) -> bool:
        calls.append(b)
        return real_compare(a, b)

    monkeypatch.setattr(webhooks_module.hmac, "compare_digest", spy)
    verify_webhook(body, header, webhook_secret)
    assert len(calls) == 3
