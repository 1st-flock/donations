"""HTTP transport tests — retry policy, idempotency forwarding, default base URL."""

from __future__ import annotations

import pytest
from pytest_httpx import HTTPXMock

from donations_embed import (
    ApiError,
    BadGatewayError,
    Client,
    RateLimitError,
    ServiceUnavailableError,
    idempotency_key,
)
from donations_embed._http import DEFAULT_BASE_URL
from tests.conftest import TEST_BASE_URL, TEST_SECRET_KEY

# ----------------------------------------------------------------- retry policy

async def test_retries_500_until_success(httpx_mock: HTTPXMock) -> None:
    """A transient 500 followed by a success should resolve to the success body."""
    httpx_mock.add_response(status_code=500, json={"code": "boom", "message": "first"})
    httpx_mock.add_response(status_code=500, json={"code": "boom", "message": "second"})
    httpx_mock.add_response(json={"donations": [], "next_cursor": None})

    client = Client(
        api_key=TEST_SECRET_KEY,
        base_url=TEST_BASE_URL,
        max_retries=2,
    )
    try:
        result = await client.list_donations()
        assert result.donations == []
    finally:
        await client.aclose()
    # Three attempts total (1 initial + 2 retries).
    assert len(httpx_mock.get_requests()) == 3


async def test_retries_502_until_exhausted_then_raises(httpx_mock: HTTPXMock) -> None:
    """Exhausted retries surface the last response as the typed error."""
    for _ in range(4):  # 1 initial + 3 retries
        httpx_mock.add_response(
            status_code=502,
            json={"code": "processor_error", "message": "still bad"},
        )

    client = Client(
        api_key=TEST_SECRET_KEY,
        base_url=TEST_BASE_URL,
        max_retries=3,
    )
    try:
        with pytest.raises(BadGatewayError) as exc:
            await client.list_donations()
        assert exc.value.code == "processor_error"
    finally:
        await client.aclose()
    assert len(httpx_mock.get_requests()) == 4


async def test_does_not_retry_on_4xx(httpx_mock: HTTPXMock) -> None:
    """400 / 401 / 404 are caller errors — never auto-retry."""
    httpx_mock.add_response(status_code=400, json={"code": "bad", "message": "no"})

    client = Client(
        api_key=TEST_SECRET_KEY,
        base_url=TEST_BASE_URL,
        max_retries=3,
    )
    try:
        with pytest.raises(ApiError):
            await client.list_donations()
    finally:
        await client.aclose()
    # Single request — no retry attempted.
    assert len(httpx_mock.get_requests()) == 1


async def test_does_not_retry_on_429(httpx_mock: HTTPXMock) -> None:
    """429 is back-pressure — caller decides retry timing via ``RateLimitError.retry_after``."""
    httpx_mock.add_response(
        status_code=429,
        headers={"Retry-After": "5"},
        json={"code": "rate_limited", "message": "slow down"},
    )

    client = Client(
        api_key=TEST_SECRET_KEY,
        base_url=TEST_BASE_URL,
        max_retries=3,
    )
    try:
        with pytest.raises(RateLimitError) as exc:
            await client.list_donations()
        assert exc.value.retry_after == 5.0
    finally:
        await client.aclose()
    assert len(httpx_mock.get_requests()) == 1


async def test_max_retries_zero_disables_retry(httpx_mock: HTTPXMock) -> None:
    httpx_mock.add_response(status_code=503, json={"code": "down", "message": "nope"})

    client = Client(
        api_key=TEST_SECRET_KEY,
        base_url=TEST_BASE_URL,
        max_retries=0,
    )
    try:
        with pytest.raises(ServiceUnavailableError):
            await client.list_donations()
    finally:
        await client.aclose()
    assert len(httpx_mock.get_requests()) == 1


async def test_retries_504(httpx_mock: HTTPXMock) -> None:
    """504 Gateway Timeout is treated as retryable like other 5xx."""
    httpx_mock.add_response(status_code=504, json={"code": "timeout", "message": "first"})
    httpx_mock.add_response(json={"donations": [], "next_cursor": None})

    client = Client(api_key=TEST_SECRET_KEY, base_url=TEST_BASE_URL, max_retries=1)
    try:
        await client.list_donations()
    finally:
        await client.aclose()
    assert len(httpx_mock.get_requests()) == 2


# ------------------------------------------------------------- idempotency keys

async def test_idempotency_key_helper_format() -> None:
    key = idempotency_key("refund")
    assert key.startswith("refund:")
    # uuid4 is 36 chars
    assert len(key.removeprefix("refund:")) == 36


async def test_idempotency_key_helper_rejects_blank() -> None:
    with pytest.raises(ValueError, match="non-empty"):
        idempotency_key("")


async def test_idempotency_key_helper_rejects_whitespace() -> None:
    with pytest.raises(ValueError):
        idempotency_key("not a tag")


async def test_idempotency_key_helper_rejects_uppercase() -> None:
    with pytest.raises(ValueError):
        idempotency_key("Refund")


async def test_idempotency_key_helper_accepts_hyphens_dots_underscores() -> None:
    for tag in ("refund", "cancel-recurring", "replay.confirm", "send_receipt"):
        key = idempotency_key(tag)
        assert key.startswith(f"{tag}:")


async def test_idempotency_key_each_call_is_unique() -> None:
    keys = {idempotency_key("refund") for _ in range(5)}
    assert len(keys) == 5  # all UUIDs are distinct


# ------------------------------------------------------------- default base url

async def test_default_base_url_is_production() -> None:
    """Catch a bad accidental redirect to staging."""
    assert DEFAULT_BASE_URL == "https://api.1stflock.com"


# ------------------------------------------------------------- close behavior

async def test_aclose_is_idempotent(httpx_mock: HTTPXMock) -> None:
    """Closing twice should not raise."""
    client = Client(api_key=TEST_SECRET_KEY, base_url=TEST_BASE_URL, max_retries=0)
    await client.aclose()
    await client.aclose()
