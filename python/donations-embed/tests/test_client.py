"""Per-endpoint client tests.

Exercises every :class:`Client` method against a mocked HTTPX transport:
- Verifies the right HTTP method + path are used.
- Verifies the auth + UA headers are attached.
- Verifies query params + JSON body shaping.
- Verifies the response is decoded into the right Pydantic model.
- Verifies idempotency-key forwarding for write endpoints.
"""

from __future__ import annotations

import json
from urllib.parse import parse_qs, urlparse

import pytest
from pytest_httpx import HTTPXMock

from donations_embed import (
    Client,
    Donation,
    DonationListResponse,
    Recurring,
    RecurringCancelResponse,
    RecurringListResponse,
    RefundResponse,
    WebhookTestResponse,
    idempotency_key,
)
from donations_embed._http import DEFAULT_BASE_URL
from tests.conftest import TEST_BASE_URL, TEST_LIVE_KEY, TEST_SECRET_KEY


def _donation_record(donation_id: str = "8a1b9c4d-1234-4321-9abc-def012345678") -> dict[str, object]:
    return {
        "id": donation_id,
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


def _recurring_record() -> dict[str, object]:
    return {
        "id": "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
        "donor_name": "Sam",
        "donor_email": "sam@example.com",
        "amount_cents": 25000,
        "interval": "monthly",
        "interval_count": 1,
        "status": "active",
        "next_charge_date": "2026-05-25",
        "created_at": "2026-04-25T18:30:25Z",
    }


# ---------------------------------------------------------------- list_donations

async def test_list_donations_default_returns_typed_response(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    httpx_mock.add_response(
        method="GET",
        url=f"{TEST_BASE_URL}/v1/embed/donations",
        json={"donations": [_donation_record()], "next_cursor": None},
    )
    result = await client.list_donations()
    assert isinstance(result, DonationListResponse)
    assert len(result.donations) == 1
    assert isinstance(result.donations[0], Donation)
    assert result.next_cursor is None


async def test_list_donations_forwards_query_params(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    httpx_mock.add_response(
        method="GET",
        json={"donations": [], "next_cursor": "next-page-token"},
    )
    await client.list_donations(
        cursor="page-2",
        limit=100,
        fund_id="6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001",
        donor_email="sam@example.com",
    )
    request = httpx_mock.get_request()
    assert request is not None
    qs = parse_qs(urlparse(str(request.url)).query)
    assert qs["cursor"] == ["page-2"]
    assert qs["limit"] == ["100"]
    assert qs["fund_id"] == ["6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001"]
    assert qs["donor_email"] == ["sam@example.com"]


async def test_list_donations_omits_unset_query_params(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    httpx_mock.add_response(
        method="GET",
        json={"donations": [], "next_cursor": None},
    )
    await client.list_donations(limit=10)
    request = httpx_mock.get_request()
    assert request is not None
    qs = parse_qs(urlparse(str(request.url)).query)
    assert "limit" in qs
    # The defaults we passed as None should NOT appear as the literal "None" string
    assert "cursor" not in qs
    assert "fund_id" not in qs
    assert "donor_email" not in qs


async def test_list_donations_pagination_cursor_returned(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    httpx_mock.add_response(
        method="GET",
        json={"donations": [_donation_record()], "next_cursor": "opaque-next-page"},
    )
    page = await client.list_donations()
    assert page.next_cursor == "opaque-next-page"


# ----------------------------------------------------------------- get_donation

async def test_get_donation_returns_typed_donation(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    donation_id = "8a1b9c4d-1234-4321-9abc-def012345678"
    httpx_mock.add_response(
        method="GET",
        url=f"{TEST_BASE_URL}/v1/embed/donations/{donation_id}",
        json=_donation_record(donation_id),
    )
    donation = await client.get_donation(donation_id)
    assert isinstance(donation, Donation)
    assert str(donation.id) == donation_id
    assert donation.gross_amount_cents == 5175


async def test_get_donation_accepts_uuid_object(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    from uuid import UUID

    donation_id = UUID("8a1b9c4d-1234-4321-9abc-def012345678")
    httpx_mock.add_response(json=_donation_record(str(donation_id)))
    await client.get_donation(donation_id)
    request = httpx_mock.get_request()
    assert request is not None
    assert str(donation_id) in str(request.url)


# -------------------------------------------------------------- refund_donation

async def test_refund_donation_full(client: Client, httpx_mock: HTTPXMock) -> None:
    donation_id = "8a1b9c4d-1234-4321-9abc-def012345678"
    httpx_mock.add_response(
        method="POST",
        url=f"{TEST_BASE_URL}/v1/embed/donations/{donation_id}/refund",
        json={
            "donation_id": donation_id,
            "refund_amount_cents": 5175,
            "refunded_at": "2026-04-25T18:35:00Z",
            "processor_refund_id": "ref_8a1b9c4d",
        },
    )
    refund = await client.refund_donation(donation_id)
    assert isinstance(refund, RefundResponse)
    assert refund.refund_amount_cents == 5175
    request = httpx_mock.get_request()
    assert request is not None
    body = json.loads(request.content)
    # Full refund — request body should be empty (no amount, no reason).
    assert body == {}


async def test_refund_donation_partial(client: Client, httpx_mock: HTTPXMock) -> None:
    donation_id = "8a1b9c4d-1234-4321-9abc-def012345678"
    httpx_mock.add_response(
        method="POST",
        json={
            "donation_id": donation_id,
            "refund_amount_cents": 1000,
            "refunded_at": "2026-04-25T18:35:00Z",
            "processor_refund_id": "ref_partial_001",
        },
    )
    await client.refund_donation(donation_id, amount_cents=1000, reason="Donor adjustment")
    request = httpx_mock.get_request()
    assert request is not None
    body = json.loads(request.content)
    assert body == {"amount_cents": 1000, "reason": "Donor adjustment"}


async def test_refund_donation_forwards_idempotency_key(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    donation_id = "8a1b9c4d-1234-4321-9abc-def012345678"
    httpx_mock.add_response(
        method="POST",
        json={
            "donation_id": donation_id,
            "refund_amount_cents": 100,
            "refunded_at": "2026-04-25T18:35:00Z",
            "processor_refund_id": "ref_x",
        },
    )
    key = idempotency_key("refund")
    await client.refund_donation(donation_id, amount_cents=100, idempotency_key=key)
    request = httpx_mock.get_request()
    assert request is not None
    assert request.headers.get("Idempotency-Key") == key


async def test_refund_donation_omits_idempotency_key_when_unset(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    donation_id = "8a1b9c4d-1234-4321-9abc-def012345678"
    httpx_mock.add_response(
        method="POST",
        json={
            "donation_id": donation_id,
            "refund_amount_cents": 100,
            "refunded_at": "2026-04-25T18:35:00Z",
            "processor_refund_id": "ref_x",
        },
    )
    await client.refund_donation(donation_id, amount_cents=100)
    request = httpx_mock.get_request()
    assert request is not None
    assert "Idempotency-Key" not in request.headers


# ----------------------------------------------------------------- list_recurring

async def test_list_recurring_returns_typed_response(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    httpx_mock.add_response(
        method="GET",
        url=f"{TEST_BASE_URL}/v1/embed/recurring",
        json={"recurring": [_recurring_record()], "next_cursor": None},
    )
    result = await client.list_recurring()
    assert isinstance(result, RecurringListResponse)
    assert len(result.recurring) == 1
    assert isinstance(result.recurring[0], Recurring)


async def test_list_recurring_with_status_filter(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    httpx_mock.add_response(json={"recurring": [], "next_cursor": None})
    await client.list_recurring(status="active", limit=25)
    request = httpx_mock.get_request()
    assert request is not None
    qs = parse_qs(urlparse(str(request.url)).query)
    assert qs["status"] == ["active"]
    assert qs["limit"] == ["25"]


# --------------------------------------------------------------- cancel_recurring

async def test_cancel_recurring_first_call(client: Client, httpx_mock: HTTPXMock) -> None:
    recurring_id = "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab"
    httpx_mock.add_response(
        method="POST",
        url=f"{TEST_BASE_URL}/v1/embed/recurring/{recurring_id}/cancel",
        json={"id": recurring_id, "status": "cancelled"},
    )
    result = await client.cancel_recurring(recurring_id)
    assert isinstance(result, RecurringCancelResponse)
    assert result.already_cancelled is False


async def test_cancel_recurring_idempotent_replay(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    recurring_id = "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab"
    httpx_mock.add_response(
        method="POST",
        json={
            "id": recurring_id,
            "status": "cancelled",
            "already_cancelled": True,
        },
    )
    result = await client.cancel_recurring(recurring_id, idempotency_key="cancel:abcd-1234")
    assert result.already_cancelled is True
    request = httpx_mock.get_request()
    assert request is not None
    assert request.headers.get("Idempotency-Key") == "cancel:abcd-1234"


# ----------------------------------------------------------------- test_webhook

async def test_test_webhook_default_event_type(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    httpx_mock.add_response(
        method="POST",
        url=f"{TEST_BASE_URL}/v1/embed/webhooks/test",
        json={"event_id": "evt_test_a1b2c3d4e5f6", "queued": True},
    )
    result = await client.test_webhook()
    assert isinstance(result, WebhookTestResponse)
    assert result.queued is True
    assert result.event_id == "evt_test_a1b2c3d4e5f6"
    request = httpx_mock.get_request()
    assert request is not None
    assert json.loads(request.content) == {"event_type": "donation.created"}


async def test_test_webhook_explicit_event_type(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    httpx_mock.add_response(
        method="POST",
        json={"event_id": "evt_test_xyz", "queued": True},
    )
    await client.test_webhook("recurring.payment_succeeded")
    request = httpx_mock.get_request()
    assert request is not None
    assert json.loads(request.content)["event_type"] == "recurring.payment_succeeded"


# ------------------------------------------------------------- common headers

async def test_authorization_header_is_bearer_secret_key(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    httpx_mock.add_response(json={"donations": [], "next_cursor": None})
    await client.list_donations()
    request = httpx_mock.get_request()
    assert request is not None
    assert request.headers.get("Authorization") == f"Bearer {TEST_SECRET_KEY}"


async def test_user_agent_header_includes_sdk_version(
    client: Client, httpx_mock: HTTPXMock
) -> None:
    httpx_mock.add_response(json={"donations": [], "next_cursor": None})
    await client.list_donations()
    request = httpx_mock.get_request()
    assert request is not None
    ua = request.headers.get("User-Agent", "")
    assert "onefirstflock-donations-embed/1.1.0" in ua
    assert "python/" in ua


async def test_accept_header_is_json(client: Client, httpx_mock: HTTPXMock) -> None:
    httpx_mock.add_response(json={"donations": [], "next_cursor": None})
    await client.list_donations()
    request = httpx_mock.get_request()
    assert request is not None
    assert request.headers.get("Accept") == "application/json"


# ------------------------------------------------------------- async context

async def test_client_can_be_used_as_async_context_manager(
    httpx_mock: HTTPXMock,
) -> None:
    httpx_mock.add_response(json={"donations": [], "next_cursor": None})
    async with Client(api_key=TEST_SECRET_KEY, base_url=TEST_BASE_URL, max_retries=0) as c:
        result = await c.list_donations()
        assert isinstance(result, DonationListResponse)


# ------------------------------------------------------------- shared httpx client

async def test_caller_supplied_http_client_not_closed_by_aclose(
    httpx_mock: HTTPXMock,
) -> None:
    """When a caller supplies their own ``httpx.AsyncClient`` we must not close it."""
    import httpx
    shared = httpx.AsyncClient()
    httpx_mock.add_response(json={"donations": [], "next_cursor": None})

    client = Client(
        api_key=TEST_SECRET_KEY,
        base_url=TEST_BASE_URL,
        http_client=shared,
        max_retries=0,
    )
    await client.list_donations()
    await client.aclose()
    # The shared client should still be usable.
    assert not shared.is_closed
    await shared.aclose()


# ------------------------------------------------------------- base url shaping

async def test_base_url_trailing_slash_is_tolerated(httpx_mock: HTTPXMock) -> None:
    """The transport strips trailing slashes so neither shape produces ``//v1/...``."""
    httpx_mock.add_response(
        method="GET",
        url=f"{TEST_BASE_URL}/v1/embed/donations",
        json={"donations": [], "next_cursor": None},
    )
    client = Client(
        api_key=TEST_SECRET_KEY,
        base_url=TEST_BASE_URL + "/",
        max_retries=0,
    )
    try:
        await client.list_donations()
    finally:
        await client.aclose()


# ------------------------------------------------------------- environment

async def test_environment_resolves_to_live_for_sk_live_key() -> None:
    """A ``sk_live_*`` secret key resolves to the ``"live"`` environment."""
    client = Client(api_key=TEST_LIVE_KEY, base_url=TEST_BASE_URL)
    try:
        assert client.environment == "live"
    finally:
        await client.aclose()


async def test_environment_resolves_to_test_for_sk_test_key() -> None:
    """A ``sk_test_*`` secret key resolves to the ``"test"`` environment."""
    client = Client(api_key=TEST_SECRET_KEY, base_url=TEST_BASE_URL)
    try:
        assert client.environment == "test"
    finally:
        await client.aclose()


@pytest.mark.parametrize(
    "bad_key",
    [
        "",
        "not-a-key",
        "pk_live_xxx",
        "pk_test_xxx",
        "sk_unknown_xxx",
        "sk_live",  # missing trailing underscore + payload
        "SK_LIVE_xxx",  # uppercase prefix
    ],
)
def test_constructor_rejects_non_secret_keys(bad_key: str) -> None:
    """Empty, publishable, and unknown-prefix keys raise ``ValueError``."""
    with pytest.raises(ValueError):
        Client(api_key=bad_key, base_url=TEST_BASE_URL)


def test_constructor_rejects_non_string_keys() -> None:
    """A non-string ``api_key`` (e.g. ``None``) raises ``ValueError``.

    The Pydantic-mypy plugin lets callers compose Settings models that
    might unwrap ``None``-valued env vars. We surface that as a
    construction-time ``ValueError`` rather than a runtime ``TypeError``.
    """
    # Cast through ``Any`` — we are deliberately exercising the runtime
    # shape check, not type-checking compliance.
    from typing import Any, cast

    with pytest.raises(ValueError):
        Client(api_key=cast(Any, None), base_url=TEST_BASE_URL)


async def test_default_base_url_is_single_api_host() -> None:
    """Live and test SDKs share the single API host (no env-routing client-side).

    Server-side SDKs do not switch hosts based on environment — the
    platform routes between live and sandbox processors based on the
    supplied secret key. Customers running against an internal
    pre-prod / staging host can still override ``base_url`` explicitly.
    """
    live = Client(api_key=TEST_LIVE_KEY)
    test = Client(api_key=TEST_SECRET_KEY)
    try:
        # Direct attribute access on the transport keeps the assertion
        # honest — we are verifying the *resolved* base URL, not a copy.
        assert live._transport._base_url == DEFAULT_BASE_URL
        assert test._transport._base_url == DEFAULT_BASE_URL
    finally:
        await live.aclose()
        await test.aclose()
