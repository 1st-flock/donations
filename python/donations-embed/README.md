# onefirstflock-donations-embed

Server-side Python SDK for the [1st Flock Donations Embed API][api-docs]. Typed
async client, constant-time webhook signature verification, and Pydantic v2
models for every documented request, response, and webhook payload.

- **Python:** 3.10+
- **Async:** httpx-based client (`asyncio` + `anyio`)
- **Typed:** strict mypy clean; Pydantic v2 throughout
- **Tested:** 130+ unit tests covering signer, client, models, errors, retries

## Install

```bash
pip install onefirstflock-donations-embed
# or
uv add onefirstflock-donations-embed
```

## Quickstart

### Verify a webhook in FastAPI

```python
import os
from fastapi import FastAPI, Header, HTTPException, Request
from donations_embed import (
    DonationCompletedEvent,
    DonationRefundedEvent,
    WebhookSignatureError,
    WebhookTimestampError,
    WebhookFormatError,
    verify_webhook,
)

app = FastAPI()
WEBHOOK_SECRET = os.environ["FLOCK_WEBHOOK_SECRET"]

@app.post("/webhooks/donations")
async def receive_webhook(
    request: Request,
    flock_signature: str = Header(..., alias="Flock-Signature"),
) -> dict[str, str]:
    body = await request.body()
    try:
        event = verify_webhook(body, flock_signature, WEBHOOK_SECRET)
    except (WebhookSignatureError, WebhookTimestampError, WebhookFormatError):
        # Always return 401 — never confirm which check failed.
        raise HTTPException(status_code=401, detail="invalid signature") from None

    match event:
        case DonationCompletedEvent():
            await enqueue_receipt(event.data.object)
        case DonationRefundedEvent():
            await reverse_receipt(event.data.object)
        case _:
            pass  # Ignore unknown event types.

    # Always 2xx after a successful verify; the platform retries on non-2xx.
    return {"status": "ok"}
```

### Issue a refund

```python
import os
from donations_embed import Client, idempotency_key

async def refund_a_donation(donation_id: str) -> None:
    async with Client(api_key=os.environ["FLOCK_API_KEY"]) as client:
        result = await client.refund_donation(
            donation_id,
            amount_cents=1000,            # $10.00 partial refund (omit for full)
            reason="Donor adjustment",
            idempotency_key=idempotency_key("refund"),
        )
        print(result.processor_refund_id, result.refund_amount_cents)
```

### List donations + paginate

```python
async def stream_all_donations() -> None:
    async with Client(api_key=os.environ["FLOCK_API_KEY"]) as client:
        cursor: str | None = None
        while True:
            page = await client.list_donations(cursor=cursor, limit=200)
            for donation in page.donations:
                print(donation.id, donation.gross_amount_cents, donation.status)
            if page.next_cursor is None:
                break
            cursor = page.next_cursor
```

## Authentication

The SDK requires a **secret key** issued by the platform — `sk_live_…` for
production or `sk_test_…` for sandbox. Publishable keys (`pk_…`) are
browser-only and are rejected at construction with a `ValueError`.

Never hard-code secret keys. Pull them from environment variables, your
secrets manager, or a settings library:

```python
from donations_embed import Client

client = Client(api_key=os.environ["FLOCK_API_KEY"])
```

To target the sandbox environment instead:

```python
client = Client(
    api_key="sk_test_…",
    base_url="https://api.sandbox.1stflock.com",
)
```

## Webhooks

The SDK exposes constant-time signature verification compatible with the
platform's `Flock-Signature` header (HMAC-SHA256 over `"<unix_ts>.<raw_body>"`,
5-minute timestamp tolerance, multi-secret rotation grace window).

```python
from donations_embed import verify_webhook, verify_webhook_async

# Sync (use from sync handlers / worker threads):
event = verify_webhook(body, signature_header, secret)

# Async (use from inside async middleware):
event = await verify_webhook_async(body, signature_header, secret)
```

`event` is the discriminated union `WebhookEvent`. Use `match` (Python 3.10+)
or `isinstance` to dispatch by type:

```python
from donations_embed import (
    DonationCreatedEvent,
    DonationCompletedEvent,
    DonationFailedEvent,
    DonationRefundedEvent,
    RecurringActivatedEvent,
    RecurringCancelledEvent,
    RecurringPaymentFailedEvent,
    RecurringPaymentSucceededEvent,
    KeyFrozenEvent,
)

match event:
    case DonationCompletedEvent():
        ...
    case DonationRefundedEvent():
        ...
```

### Verification failures

`verify_webhook` raises distinct exceptions so you can log failure modes
separately even though the HTTP response should be the same `401` in every
case:

| Exception                  | Cause                                            |
| -------------------------- | ------------------------------------------------ |
| `WebhookFormatError`       | `Flock-Signature` header is malformed/missing    |
| `WebhookTimestampError`    | Timestamp outside 5-minute tolerance (replay)    |
| `WebhookSignatureError`    | Wrong secret or tampered body                    |

All inherit from `WebhookError`, which inherits from `DonationsEmbedError`.

### Dedup by `Flock-Event-Id`

Webhook delivery is at-least-once. Persist `event.id` (also exposed as the
`Flock-Event-Id` HTTP header) and short-circuit re-deliveries:

```python
if await already_processed(event.id):
    return {"status": "ok"}
await record_event(event.id)
```

## Errors

Every API call raises a typed exception on a non-2xx response. Catch the
common base (`ApiError`) for blanket handling, or pivot on specific
subclasses for domain logic:

```python
from donations_embed import (
    ApiError,
    AuthError,
    BadGatewayError,
    ConflictError,
    ForbiddenError,
    GoneError,
    NotFoundError,
    RateLimitError,
    ServiceUnavailableError,
    ValidationError,
)

try:
    refund = await client.refund_donation(donation_id, amount_cents=1000)
except RateLimitError as exc:
    await asyncio.sleep(exc.retry_after or 1)
    # ... retry
except ConflictError:
    log.warning("Donation %s already fully refunded", donation_id)
except (NotFoundError, AuthError, ForbiddenError):
    raise
except ApiError as exc:
    log.error("Refund failed: status=%s code=%s message=%s",
              exc.status_code, exc.code, exc.message)
    raise
```

| HTTP status | Exception                  |
| ----------- | -------------------------- |
| 400 / 422   | `ValidationError`          |
| 401         | `AuthError`                |
| 403         | `ForbiddenError`           |
| 404         | `NotFoundError`            |
| 409         | `ConflictError`            |
| 410         | `GoneError`                |
| 429         | `RateLimitError`           |
| 502         | `BadGatewayError`          |
| 503         | `ServiceUnavailableError`  |
| other       | `ApiError`                 |

Every exception carries:

- `status_code: int`
- `code: str | None` — stable, machine-readable identifier from the response body
- `message: str` — human-readable description
- `details: dict | None` — optional extra data
- `request_id: str | None` — server correlation ID (`x-request-id` header)

`RateLimitError` additionally exposes `retry_after: float | None` parsed from
the `Retry-After` response header.

## Retries

The transport retries 5xx responses (500/502/503/504) and transient network
errors (`httpx.ConnectError`, timeouts, etc.) with exponential backoff and
jitter. 4xx responses and 429s are NEVER auto-retried — they're caller errors
or back-pressure that the application must handle.

```python
client = Client(
    api_key=os.environ["FLOCK_API_KEY"],
    max_retries=5,    # default: 3
    timeout=15.0,     # default: 30.0 seconds
)
```

## Idempotency

Mutating endpoints (`refund_donation`, `cancel_recurring`) accept an
`idempotency_key` argument that is forwarded as the `Idempotency-Key` HTTP
header. Replays return the original response without performing the
side effect a second time.

`idempotency_key()` generates a fresh tagged UUID:

```python
from donations_embed import idempotency_key

key = idempotency_key("refund")  # → "refund:1f2dab36-2a55-4f11-bdc8-2a2a4a95b001"
await client.refund_donation(donation_id, amount_cents=1000, idempotency_key=key)
```

## Sharing an HTTP client

Pass a pre-configured `httpx.AsyncClient` to share connection pools, set a
proxy, or inject test transports. The SDK will not close a caller-supplied
client.

```python
import httpx
from donations_embed import Client

shared_http = httpx.AsyncClient(proxies="http://corp-proxy:3128")
client = Client(api_key="sk_live_…", http_client=shared_http)
```

## Examples

See [`examples/`](./examples/):

- [`verify_webhook.py`](./examples/verify_webhook.py) — minimal FastAPI endpoint
- [`refund_donation.py`](./examples/refund_donation.py) — issue a partial refund
- [`stream_recurring.py`](./examples/stream_recurring.py) — paginate recurring
  schedules and cancel inactive ones

## Versioning

This SDK follows [semantic versioning](https://semver.org/). The 1.x line
guarantees backwards compatibility for the public surface — anything imported
from the top-level `donations_embed` package. Internal modules prefixed with
an underscore (`_http`, `_idempotency`, `_version`) are NOT part of the
public API and may change between minor versions.

## Development

```bash
cd donations-embed
uv sync --all-extras
uv run pytest -v
uv run mypy src
uv run ruff check src tests
```

[api-docs]: https://docs.1stflock.com/donations-embed
