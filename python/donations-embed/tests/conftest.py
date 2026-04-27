"""Shared pytest fixtures for the donations-embed Python SDK suite."""

from __future__ import annotations

import hashlib
import hmac
import json
from collections.abc import AsyncIterator
from typing import Any

import pytest
import pytest_asyncio

from donations_embed import Client

TEST_SECRET_KEY = "sk_test_abcdef0123456789"
TEST_LIVE_KEY = "sk_live_abcdef0123456789"
TEST_BASE_URL = "https://api.test.local"
TEST_WEBHOOK_SECRET = "whsec_test_3f8a9c2b1d4e5f6a7b8c9d0e1f2a3b4c"


@pytest.fixture
def webhook_secret() -> str:
    """A deterministic HMAC signing secret for verification tests."""
    return TEST_WEBHOOK_SECRET


def make_signature(secret: str, timestamp: int, body: bytes) -> str:
    """Build a valid ``Flock-Signature`` header value from inputs.

    Mirrors ``app/services/finance/embed/webhook_signer.sign`` byte-for-byte
    so the verification test cross-checks the platform-side signer's output.
    """
    payload = f"{timestamp}.".encode() + body
    digest = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    return f"t={timestamp},v1={digest}"


def make_signature_multi(secrets: list[str], timestamp: int, body: bytes) -> str:
    """Build a header with multiple ``v1=`` segments (rotation grace window)."""
    parts = [f"t={timestamp}"]
    for s in secrets:
        payload = f"{timestamp}.".encode() + body
        digest = hmac.new(s.encode("utf-8"), payload, hashlib.sha256).hexdigest()
        parts.append(f"v1={digest}")
    return ",".join(parts)


def encode_event(event: dict[str, Any]) -> bytes:
    """Serialize an event payload to bytes the way an HTTP server would.

    We use ``separators=(",", ":")`` to match a typical compact JSON output;
    the exact serialization does not matter for the verifier as long as
    callers verify against the *same* bytes they received off the wire.
    """
    return json.dumps(event, separators=(",", ":")).encode("utf-8")


@pytest_asyncio.fixture
async def client() -> AsyncIterator[Client]:
    """A :class:`Client` configured against the test base URL.

    ``pytest-httpx`` intercepts every outbound request from the underlying
    ``httpx.AsyncClient`` so no real network traffic happens.
    """
    c = Client(api_key=TEST_SECRET_KEY, base_url=TEST_BASE_URL, max_retries=0)
    try:
        yield c
    finally:
        await c.aclose()


@pytest_asyncio.fixture
async def client_with_retries() -> AsyncIterator[Client]:
    """A :class:`Client` with retries enabled for retry-policy tests."""
    c = Client(api_key=TEST_SECRET_KEY, base_url=TEST_BASE_URL, max_retries=3, timeout=5.0)
    try:
        yield c
    finally:
        await c.aclose()
