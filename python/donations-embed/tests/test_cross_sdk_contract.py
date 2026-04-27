"""Cross-SDK contract test (Plan 5F).

Loads the canonical fixture file at
``cross-sdk-fixtures/webhook-events.json`` (committed at the worktree root
so all three SDKs reach the same bytes) and replays every scenario through
this SDK's :func:`donations_embed.verify_webhook`.

The same JSON file is consumed by the Node and Go contract tests; if all
three suites stay green, a webhook signed by main-api is verifiable by any
SDK byte-for-byte.

When updating the fixture, run::

    python3 -m donations_embed.scripts.regenerate_canonical_fixtures  # (TODO)

…or, until that helper exists, regenerate the signatures via main-api's
``app/services/finance/embed/webhook_signer.py`` directly. The
``expected_signature_v1_hex`` field in each entry MUST match what that
signer produces for ``(secret, canonical_timestamp + ts_offset, body)``.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from donations_embed import (
    WebhookFormatError,
    WebhookSignatureError,
    WebhookTimestampError,
    verify_webhook,
)
from donations_embed.webhooks import _compute_expected

# The fixture file lives three levels up from this test (at the donations
# repo root — sibling to python/, node/, go/). We resolve via Path so the
# test works no matter where pytest is invoked from.
#   parents[0] = tests/
#   parents[1] = python/donations-embed/
#   parents[2] = python/
#   parents[3] = donations/
FIXTURE_PATH = (
    Path(__file__).resolve().parents[3] / "cross-sdk-fixtures" / "webhook-events.json"
)

# Map the language-neutral error names in the fixture's
# ``error_classes.python`` block to the actual exception classes this SDK
# raises. Keep in lockstep with the JSON.
_PYTHON_ERROR_CLASSES: dict[str, type[Exception]] = {
    "WebhookSignatureError": WebhookSignatureError,
    "WebhookTimestampError": WebhookTimestampError,
    "WebhookFormatError": WebhookFormatError,
}


def _load_fixture() -> dict[str, Any]:
    """Load and parse the canonical fixture JSON.

    Raises:
        FileNotFoundError: When the fixture file is missing — typically a
            sign that the worktree was not checked out fully or that the
            fixture path drifted from the committed location.
    """
    if not FIXTURE_PATH.is_file():
        raise FileNotFoundError(
            f"canonical cross-SDK fixture missing at {FIXTURE_PATH}; "
            "ensure cross-sdk-fixtures/webhook-events.json is committed"
        )
    return json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


_FIXTURE = _load_fixture()
_EVENTS = _FIXTURE["events"]
_SHARED_SECRET: str = _FIXTURE["shared_secret"]
_CANONICAL_TS: int = _FIXTURE["canonical_timestamp"]
_TOLERANCE: int = _FIXTURE["tolerance_seconds"]


def _signature_header_for(event: dict[str, Any]) -> str:
    """Build the ``Flock-Signature`` header string for the scenario.

    Resolution order:

    1. ``raw_signature_header_override`` — used by malformed-header
       scenarios that need to inject a structurally invalid header
       (missing ``t=``, etc.) the helper would never emit.
    2. ``supplied_signature_v1_hex`` — used by tampered-body /
       wrong-digest scenarios; we wrap it with the canonical timestamp
       so the format is otherwise valid.
    3. ``expected_signature_v1_hex`` — used by happy-path scenarios; the
       signature was produced by main-api's signer and is the correct
       digest for this body+ts+secret.
    """
    if "raw_signature_header_override" in event:
        return event["raw_signature_header_override"]
    ts = _CANONICAL_TS + event.get("ts_offset_from_canonical", 0)
    digest = event.get("supplied_signature_v1_hex") or event["expected_signature_v1_hex"]
    return f"t={ts},v1={digest}"


# Anchor the fake "current time" right at the canonical timestamp so the
# happy-path events fall inside the tolerance window. The replay-test
# event uses ts_offset_from_canonical=-3600, which is outside.
_NOW_FOR_TESTS = float(_CANONICAL_TS)


def test_fixture_loads_and_has_minimum_scenarios() -> None:
    """Sanity check: the fixture loaded and carries enough scenarios."""
    assert _FIXTURE["version"]
    assert _SHARED_SECRET
    assert _CANONICAL_TS > 0
    assert _TOLERANCE > 0
    # Plan 5F acceptance: 8+ scenarios covering happy + 3 failure modes.
    assert len(_EVENTS) >= 8, f"need >=8 events, got {len(_EVENTS)}"
    # At least one of each failure category must be present.
    error_classes_seen = {
        e.get("expected_error") for e in _EVENTS if not e.get("valid")
    }
    assert "WebhookSignatureError" in error_classes_seen
    assert "WebhookTimestampError" in error_classes_seen
    assert "WebhookFormatError" in error_classes_seen


@pytest.mark.parametrize(
    "event",
    [e for e in _EVENTS if e.get("valid")],
    ids=[e["id"] for e in _EVENTS if e.get("valid")],
)
def test_valid_signature_matches_main_api_signer(event: dict[str, Any]) -> None:
    """Every happy-path event recomputes byte-for-byte under this SDK.

    This is the core of the contract: if ``_compute_expected`` produces a
    different hex digest than main-api's signer, our verifier would
    reject genuine webhook deliveries.
    """
    body = event["body_unsigned"].encode("utf-8")
    ts = _CANONICAL_TS + event.get("ts_offset_from_canonical", 0)
    expected = event["expected_signature_v1_hex"]
    assert _compute_expected(_SHARED_SECRET, ts, body) == expected


@pytest.mark.parametrize(
    "event",
    [e for e in _EVENTS if e.get("valid")],
    ids=[e["id"] for e in _EVENTS if e.get("valid")],
)
def test_valid_event_verifies_and_returns_typed_envelope(event: dict[str, Any]) -> None:
    """End-to-end: each valid fixture parses through verify_webhook."""
    body = event["body_unsigned"].encode("utf-8")
    header = _signature_header_for(event)
    parsed = verify_webhook(
        body,
        header,
        _SHARED_SECRET,
        tolerance_seconds=_TOLERANCE,
        now=_NOW_FOR_TESTS,
    )
    assert parsed.type == event["type"]


@pytest.mark.parametrize(
    "event",
    [e for e in _EVENTS if not e.get("valid")],
    ids=[e["id"] for e in _EVENTS if not e.get("valid")],
)
def test_invalid_event_raises_documented_error(event: dict[str, Any]) -> None:
    """Each negative scenario must raise its documented exception."""
    body = event["body_unsigned"].encode("utf-8")
    header = _signature_header_for(event)
    expected_cls = _PYTHON_ERROR_CLASSES[event["expected_error"]]
    with pytest.raises(expected_cls):
        verify_webhook(
            body,
            header,
            _SHARED_SECRET,
            tolerance_seconds=_TOLERANCE,
            now=_NOW_FOR_TESTS,
        )


def test_error_class_table_matches_sdk_exports() -> None:
    """Guard against drift between the JSON's python error mapping and the actual SDK exports."""
    declared = _FIXTURE["error_classes"]["python"]
    for fixture_name, sdk_name in declared.items():
        # ``fixture_name`` is the language-neutral key; for Python it should
        # equal the SDK exception class's ``__name__`` (we re-export it
        # under the same identifier).
        cls = _PYTHON_ERROR_CLASSES[fixture_name]
        assert cls.__name__ == sdk_name, (
            f"fixture says python.{fixture_name}={sdk_name!r}, "
            f"but SDK exposes {cls.__name__!r}"
        )
