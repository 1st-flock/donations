"""Error parsing + status-code → exception mapping tests.

Driven through :class:`donations_embed.Client` (rather than the internal
transport) so we exercise the full public path. ``pytest_httpx``
intercepts the outbound request and returns canned 4xx/5xx responses.
"""

from __future__ import annotations

from typing import Any

import httpx
import pytest
from pytest_httpx import HTTPXMock

from donations_embed import (
    ApiError,
    AuthError,
    BadGatewayError,
    Client,
    ConflictError,
    DonationsEmbedError,
    ForbiddenError,
    GoneError,
    NotFoundError,
    RateLimitError,
    ServiceUnavailableError,
    ValidationError,
)
from tests.conftest import TEST_BASE_URL


def _enqueue(mock: HTTPXMock, *, status: int, json_body: Any | None = None,
             headers: dict[str, str] | None = None, content: bytes | None = None) -> None:
    """Convenience wrapper around ``HTTPXMock.add_response`` with sensible defaults."""
    kwargs: dict[str, Any] = {"status_code": status}
    if json_body is not None:
        kwargs["json"] = json_body
    if headers is not None:
        kwargs["headers"] = headers
    if content is not None:
        kwargs["content"] = content
    mock.add_response(**kwargs)


# -------------------------------------------------------------------- 400 / 422

async def test_bad_request_raises_validation_error(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=400,
        json_body={"code": "invalid_cursor", "message": "invalid cursor"},
    )
    with pytest.raises(ValidationError) as exc:
        await client.list_donations(cursor="not-a-real-cursor")
    assert exc.value.status_code == 400
    assert exc.value.code == "invalid_cursor"
    assert exc.value.message == "invalid cursor"


async def test_validation_error_carries_details(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=422,
        json_body={
            "code": "validation_error",
            "message": "amount_cents must be positive",
            "details": {"loc": ["body", "amount_cents"]},
        },
    )
    with pytest.raises(ValidationError) as exc:
        await client.refund_donation(
            "8a1b9c4d-1234-4321-9abc-def012345678",
            amount_cents=1,
        )
    assert exc.value.status_code == 422
    assert exc.value.details == {"loc": ["body", "amount_cents"]}


# ------------------------------------------------------------- 401 / 403 / 404

async def test_unauthorized_raises_auth_error(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=401,
        json_body={"code": "unauthorized", "message": "unknown or revoked sk"},
    )
    with pytest.raises(AuthError) as exc:
        await client.get_donation("8a1b9c4d-1234-4321-9abc-def012345678")
    assert exc.value.code == "unauthorized"


async def test_forbidden_raises_forbidden_error(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=403,
        json_body={"code": "forbidden", "message": "key pair is frozen — contact support"},
    )
    with pytest.raises(ForbiddenError) as exc:
        await client.list_recurring()
    assert exc.value.code == "forbidden"


async def test_not_found_raises_not_found_error(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=404,
        json_body={"code": "not_found", "message": "donation not found"},
    )
    with pytest.raises(NotFoundError) as exc:
        await client.get_donation("00000000-0000-0000-0000-000000000000")
    assert exc.value.status_code == 404


# ------------------------------------------------------------- 409 / 410

async def test_conflict_raises_conflict_error(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=409,
        json_body={"code": "conflict", "message": "already refunded"},
    )
    with pytest.raises(ConflictError):
        await client.refund_donation("8a1b9c4d-1234-4321-9abc-def012345678")


async def test_gone_raises_gone_error(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=410,
        json_body={"code": "session_expired", "message": "session expired"},
    )
    with pytest.raises(GoneError):
        await client.get_donation("8a1b9c4d-1234-4321-9abc-def012345678")


# ----------------------------------------------------------------- 429

async def test_rate_limited_raises_with_retry_after(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=429,
        headers={"Retry-After": "12"},
        json_body={"code": "rate_limited", "message": "rate limit exceeded"},
    )
    with pytest.raises(RateLimitError) as exc:
        await client.list_donations()
    assert exc.value.status_code == 429
    assert exc.value.retry_after == 12.0
    assert exc.value.code == "rate_limited"


async def test_rate_limited_without_retry_after_header(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=429,
        json_body={"code": "rate_limited", "message": "slow down"},
    )
    with pytest.raises(RateLimitError) as exc:
        await client.list_donations()
    assert exc.value.retry_after is None


async def test_rate_limited_http_date_retry_after_returns_none(client: Client, httpx_mock: HTTPXMock) -> None:
    """Spec also allows HTTP-date format; we choose to surface None rather than parse it."""
    _enqueue(
        httpx_mock,
        status=429,
        headers={"Retry-After": "Sat, 25 Apr 2026 18:35:00 GMT"},
        json_body={"code": "rate_limited", "message": "slow down"},
    )
    with pytest.raises(RateLimitError) as exc:
        await client.list_donations()
    assert exc.value.retry_after is None


# ----------------------------------------------------------------- 5xx

async def test_500_with_message_raises_api_error(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=500,
        json_body={"code": "internal", "message": "boom"},
    )
    with pytest.raises(ApiError) as exc:
        await client.list_donations()
    assert exc.value.status_code == 500
    # Not specifically RateLimitError, ValidationError, etc.
    assert type(exc.value) is ApiError


async def test_502_raises_bad_gateway_error(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=502,
        json_body={"code": "processor_error", "message": "refund processor error"},
    )
    with pytest.raises(BadGatewayError):
        await client.refund_donation("8a1b9c4d-1234-4321-9abc-def012345678")


async def test_503_raises_service_unavailable(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=503,
        json_body={"code": "not_configured", "message": "platform pricing not configured"},
    )
    with pytest.raises(ServiceUnavailableError):
        await client.list_donations()


# ----------------------------------------------------------------- generic shape

async def test_error_includes_request_id_when_present(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=400,
        headers={"x-request-id": "req_xyz_12345"},
        json_body={"code": "invalid", "message": "bad"},
    )
    with pytest.raises(ValidationError) as exc:
        await client.list_donations()
    assert exc.value.request_id == "req_xyz_12345"
    assert "req_xyz_12345" in str(exc.value)


async def test_error_handles_non_json_body(client: Client, httpx_mock: HTTPXMock) -> None:
    """A non-JSON 5xx (e.g. an HTML error page from a load balancer) still surfaces a typed ApiError."""
    _enqueue(
        httpx_mock,
        status=500,
        content=b"<html><body>upstream gateway down</body></html>",
        headers={"Content-Type": "text/html"},
    )
    with pytest.raises(ApiError) as exc:
        await client.list_donations()
    assert exc.value.status_code == 500
    assert exc.value.code is None
    assert exc.value.message  # non-empty fallback


async def test_error_handles_empty_body(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(httpx_mock, status=500)
    with pytest.raises(ApiError):
        await client.list_donations()


async def test_all_typed_errors_subclass_donations_embed_error() -> None:
    """Catch-all base class for blanket exception handling."""
    for cls in (
        ApiError, AuthError, ForbiddenError, NotFoundError, ValidationError,
        ConflictError, GoneError, RateLimitError, BadGatewayError, ServiceUnavailableError,
    ):
        assert issubclass(cls, DonationsEmbedError)


async def test_str_representation_includes_status_and_code(client: Client, httpx_mock: HTTPXMock) -> None:
    _enqueue(
        httpx_mock,
        status=403,
        json_body={"code": "forbidden", "message": "blocked"},
    )
    with pytest.raises(ForbiddenError) as exc:
        await client.list_donations()
    rendered = str(exc.value)
    assert "403" in rendered
    assert "forbidden" in rendered
    assert "blocked" in rendered


async def test_invalid_api_key_format_rejected_at_construction() -> None:
    with pytest.raises(ValueError, match="secret key"):
        Client(api_key="pk_live_definitely_publishable")


async def test_empty_api_key_rejected() -> None:
    with pytest.raises(ValueError, match="non-empty"):
        Client(api_key="")


async def test_live_key_format_accepted() -> None:
    c = Client(api_key="sk_live_xyz", base_url=TEST_BASE_URL)
    await c.aclose()


async def test_test_key_format_accepted() -> None:
    c = Client(api_key="sk_test_xyz", base_url=TEST_BASE_URL)
    await c.aclose()


# ---------------------------------------------------- Errors raised on bad input

async def test_validate_call_argument_types_pre_request(httpx_mock: HTTPXMock) -> None:
    """Numeric parameter violation in :class:`RefundRequest` raises before any HTTP call."""
    from pydantic import ValidationError as PydanticValidationError

    client = Client(api_key="sk_test_x", base_url=TEST_BASE_URL, max_retries=0)
    try:
        with pytest.raises(PydanticValidationError):
            await client.refund_donation(
                "8a1b9c4d-1234-4321-9abc-def012345678",
                amount_cents=0,  # min=1
            )
    finally:
        await client.aclose()
    # Confirm we never hit the wire — pytest_httpx will fail the test if any
    # un-asserted requests are pending. We explicitly verify:
    assert not httpx_mock.get_requests()


async def test_unhandled_4xx_raises_generic_api_error(client: Client, httpx_mock: HTTPXMock) -> None:
    """An uncategorized 4xx (e.g. 418) surfaces as the base ApiError."""
    _enqueue(httpx_mock, status=418, json_body={"code": "teapot", "message": "i'm a teapot"})
    with pytest.raises(ApiError) as exc:
        await client.list_donations()
    assert type(exc.value) is ApiError
    assert exc.value.status_code == 418


async def test_unexpected_response_shape_falls_back(client: Client, httpx_mock: HTTPXMock) -> None:
    """An error body that is JSON but not a dict shouldn't crash the parser."""
    _enqueue(
        httpx_mock,
        status=400,
        json_body=["unexpected", "list", "shape"],
    )
    with pytest.raises(ValidationError) as exc:
        await client.list_donations()
    assert exc.value.code is None  # we couldn't extract a structured code
    assert exc.value.status_code == 400


async def test_real_httpx_error_propagates_when_no_retries() -> None:
    """When the transport raises something not in the retry whitelist, it propagates."""
    transport = httpx.MockTransport(lambda req: (_ for _ in ()).throw(httpx.InvalidURL("bad")))
    http_client = httpx.AsyncClient(transport=transport)
    client = Client(
        api_key="sk_test_x",
        base_url=TEST_BASE_URL,
        http_client=http_client,
        max_retries=0,
    )
    with pytest.raises(httpx.InvalidURL):
        await client.list_donations()
    await http_client.aclose()
