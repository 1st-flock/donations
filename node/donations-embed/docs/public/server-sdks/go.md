---
title: Go SDK
description: Server-side Go SDK for the Donations Embed API. Standard library only, zero third-party dependencies, Go 1.22+.
slug: /donations-embed/server-sdks/go
nav_order: 7
category: donations-embed
app: donations-embed
access_level: public
related_pages:
  - /donations-embed/server-sdks
  - /donations-embed/server-sdks/typescript-node
  - /donations-embed/server-sdks/python
  - /donations-embed/webhooks
  - /donations-embed/api-reference
---

# Go SDK

The Go SDK is a typed, zero-dependency client for the Donations Embed Customer SDK API plus a constant-time HMAC-SHA256 webhook verifier. It uses only the Go standard library, runs on Go 1.22 or newer, and integrates naturally with `net/http`, chi, echo, gin, and any other Go HTTP stack.

## Install

```bash
go get gitlab.com/1st-flock/donations/go/donations-embed@v1.0.0
```

Requires Go 1.22 or newer. No third-party dependencies.

## Initialise the client

```go
package main

import (
    "log"
    "os"

    donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

func main() {
    c, err := donationsembed.New(os.Getenv("FLOCK_SECRET_KEY"))
    if err != nil {
        log.Fatal(err)
    }
    _ = c
}
```

The constructor validates the key prefix; passing a publishable key (`pk_…`) or a malformed string returns a non-nil error.

A `*Client` is safe for concurrent use across goroutines once constructed.

### Functional options

| Option | Default | Notes |
| --- | --- | --- |
| `WithBaseURL("https://api.sandbox.1stflock.com")` | `https://api.1stflock.com` | Override for the sandbox cluster or self-hosted. |
| `WithHTTPClient(&http.Client{...})` | (auto) | Bring your own `*http.Client` for connection pooling, instrumentation, custom transports. |
| `WithTimeout(30 * time.Second)` | `30s` | Per-request timeout. |
| `WithRetries(3)` | `3` | Retries on 5xx + transient network errors. Pass `0` to disable. |
| `WithLogger(os.Stderr)` | nil | Emits a request log line per call. |

```go
c, err := donationsembed.New(os.Getenv("FLOCK_SECRET_KEY"),
    donationsembed.WithBaseURL("https://api.sandbox.1stflock.com"),
    donationsembed.WithTimeout(15*time.Second),
)
```

### Sandbox

Pass a sandbox key — the SDK routes to the sandbox cluster automatically based on the `_test_` prefix.

```go
c, err := donationsembed.New(os.Getenv("FLOCK_SECRET_KEY")) // sk_test_…
```

If you ever need to override the base URL explicitly, use `WithBaseURL`.

## List donations

Cursor-paginated. Page size caps at 200 with a default of 50.

```go
ctx := context.Background()
var cursor string
for {
    page, err := c.ListDonations(ctx, &donationsembed.ListDonationsParams{
        Cursor: cursor,
        Limit:  200,
    })
    if err != nil {
        log.Fatal(err)
    }
    for _, d := range page.Donations {
        fmt.Println(d.ConfirmationID, d.GrossAmountCents, d.Status)
    }
    if page.NextCursor == nil {
        break
    }
    cursor = *page.NextCursor
}
```

Filter by fund or donor email:

```go
buildingOnly, err := c.ListDonations(ctx, &donationsembed.ListDonationsParams{
    FundID: "6f1b9b54-0f0b-4d1d-9c8a-9a7e5d4d0001",
})

samsHistory, err := c.ListDonations(ctx, &donationsembed.ListDonationsParams{
    DonorEmail: "sam@example.com",
})
```

## Get a single donation

```go
donation, err := c.GetDonation(ctx, "8a1b9c4d-1234-4321-9abc-def012345678")
if err != nil {
    var nfe *donationsembed.NotFoundError
    if errors.As(err, &nfe) {
        log.Println("donation not found")
        return
    }
    log.Fatal(err)
}
fmt.Println(donation.ConfirmationID, donation.DonorEmail)
```

## Refund a donation

Idempotent on `Idempotency-Key`. Replays return the original record without re-contacting the gateway.

```go
// Full refund
key := donationsembed.IdempotencyKey("refund")
refund, err := c.RefundDonation(ctx,
    "8a1b9c4d-1234-4321-9abc-def012345678",
    &donationsembed.RefundParams{},
    donationsembed.WithIdempotencyKey(key),
)

// Partial refund — $10.00
amt := int64(1000)
reason := "Donor requested adjustment"
partial, err := c.RefundDonation(ctx,
    "8a1b9c4d-1234-4321-9abc-def012345678",
    &donationsembed.RefundParams{
        AmountCents: &amt,
        Reason:      &reason,
    },
    donationsembed.WithIdempotencyKey(donationsembed.IdempotencyKey("refund")),
)
```

If the network call times out, retry the same call with the same idempotency key — the server returns the original record without contacting the gateway again.

## List recurring schedules

```go
page, err := c.ListRecurring(ctx, &donationsembed.ListRecurringParams{
    Status: "active",
    Limit:  100,
})
for _, schedule := range page.Recurring {
    fmt.Println(schedule.DonorEmail, schedule.AmountCents, schedule.Interval)
}
```

## Cancel a recurring schedule

Idempotent. A second call returns `AlreadyCancelled: true` without re-emitting a webhook.

```go
result, err := c.CancelRecurring(ctx,
    "5b2c8e10-1ed0-4f0c-bb8a-1234567890ab",
    donationsembed.WithIdempotencyKey(donationsembed.IdempotencyKey("cancel-recurring")),
)
fmt.Println(result.Status, result.AlreadyCancelled)
```

## Fire a synthetic webhook

Useful for end-to-end testing of your webhook handler without making a real donation.

```go
result, err := c.TestWebhook(ctx, "donation.completed")
fmt.Println("Queued event id:", result.EventID)
```

Your endpoint receives a normal-looking event whose `data.object.synthetic` flag is set to `true` so your handler can branch on it and skip downstream processing during integration testing.

## Verify a webhook

The verifier is constant-time. It returns a parsed envelope on success; on failure it returns an error that wraps one of `ErrSignatureMalformed`, `ErrSignatureMismatch`, or `ErrTimestampOutOfRange`. Use `errors.Is` to dispatch on the failure mode.

Pass the **exact** body bytes you received over the wire. The signature is computed over `<unix_ts>.<raw_body>` — if you decode and re-marshal the JSON before verifying, the bytes change and the signature will not match.

The signing secret is passed as `[]byte` (not `string`) — convert with `[]byte(os.Getenv("FLOCK_WEBHOOK_SECRET"))` at the call site.

### `net/http` handler

```go
package main

import (
    "errors"
    "io"
    "log"
    "net/http"
    "os"

    donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

func main() {
    secret := []byte(os.Getenv("FLOCK_WEBHOOK_SECRET"))

    http.HandleFunc("/webhooks/flock", func(w http.ResponseWriter, r *http.Request) {
        body, err := io.ReadAll(r.Body)
        if err != nil {
            http.Error(w, "read body", http.StatusBadRequest)
            return
        }

        evt, err := donationsembed.VerifyWebhook(body, r.Header.Get("Flock-Signature"), secret)
        if err != nil {
            if errors.Is(err, donationsembed.ErrSignatureMalformed) {
                http.Error(w, "malformed delivery", http.StatusBadRequest)
                return
            }
            // Always 401 for signature/timestamp failures — never confirm which check failed.
            // ErrSignatureMismatch + ErrTimestampOutOfRange both land here.
            http.Error(w, "verification failed", http.StatusUnauthorized)
            return
        }

        switch evt.Type {
        case donationsembed.EventDonationCompleted:
            d, _ := evt.DonationData()
            // Persist d.ConfirmationID, d.GrossAmountCents, etc.
            _ = d
        case donationsembed.EventDonationRefunded:
            ref, _ := evt.DonationRefundedData()
            // Update ledger with ref.RefundAmountCents.
            _ = ref
        case donationsembed.EventKeyFrozen:
            kd, _ := evt.KeyData()
            // Page on-call: a key was auto-frozen by abuse protection.
            log.Printf("key frozen: %s reason=%s", kd.KeyPairID, kd.Reason)
        }

        w.WriteHeader(http.StatusNoContent)
    })

    log.Fatal(http.ListenAndServe(":8080", nil))
}
```

### chi middleware

```go
import (
    "io"
    "net/http"

    "github.com/go-chi/chi/v5"
    donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

func MountWebhooks(r chi.Router, secret []byte) {
    r.Post("/webhooks/flock", func(w http.ResponseWriter, r *http.Request) {
        body, err := io.ReadAll(r.Body)
        if err != nil {
            http.Error(w, "read body", http.StatusBadRequest)
            return
        }

        evt, err := donationsembed.VerifyWebhook(body, r.Header.Get("Flock-Signature"), secret)
        if err != nil {
            http.Error(w, "verification failed", http.StatusUnauthorized)
            return
        }

        // Dispatch on evt.Type, persist evt.ID for at-least-once dedup.
        _ = evt
        w.WriteHeader(http.StatusNoContent)
    })
}
```

### Dedup by `Flock-Event-Id`

Webhook delivery is at-least-once. Persist `evt.ID` (also exposed as the `Flock-Event-Id` HTTP header) and short-circuit re-deliveries:

```go
processed, err := store.AlreadyProcessed(ctx, evt.ID)
if err != nil {
    http.Error(w, "store error", http.StatusInternalServerError)
    return
}
if processed {
    w.WriteHeader(http.StatusNoContent)
    return
}
if err := store.RecordEvent(ctx, evt.ID); err != nil {
    http.Error(w, "store error", http.StatusInternalServerError)
    return
}
```

## Error handling

The SDK exposes two distinct error idioms — pick the right one for what you are doing:

| Use | When | Stdlib helper |
| --- | --- | --- |
| **Concrete error types** (`*RateLimitError`, `*ValidationError`, `*NotFoundError`, …) | API call returned a typed error and you need a field off it (`RetryAfter`, `Code`, `Details`). | [`errors.As`](https://pkg.go.dev/errors#As) — type-asserts the chain into a typed pointer. |
| **Sentinel errors** (`ErrSignatureMalformed`, `ErrSignatureMismatch`, `ErrTimestampOutOfRange`) | Webhook verifier failed and you want to branch on which check failed. | [`errors.Is`](https://pkg.go.dev/errors#Is) — walks the chain comparing identity. |

Never branch on `err.Error()` text — it is not a stable contract. Never branch on the HTTP status code — the SDK already maps it to a typed error for you.

### `errors.As` for typed API errors

`errors.As` unwraps the error chain and assigns the matched concrete type to a pointer you supply. Use it for everything coming out of the API client:

```go
import (
    "errors"
    "log"
    "time"

    donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

amt := int64(1000)
refund, err := c.RefundDonation(ctx, donationID,
    &donationsembed.RefundParams{AmountCents: &amt},
    donationsembed.WithIdempotencyKey(donationsembed.IdempotencyKey("refund")),
)
if err != nil {
    var ve *donationsembed.ValidationError
    var rl *donationsembed.RateLimitError
    var ce *donationsembed.ConflictError
    var nfe *donationsembed.NotFoundError
    switch {
    case errors.As(err, &ve):
        log.Printf("invalid request: %s (details=%v)", ve.Message, ve.Details)
    case errors.As(err, &rl):
        log.Printf("rate limited; retry after %v", rl.RetryAfter)
        time.Sleep(rl.RetryAfter)
        // ... retry
    case errors.As(err, &ce):
        log.Printf("donation %s already fully refunded", donationID)
    case errors.As(err, &nfe):
        log.Printf("donation %s not found", donationID)
    default:
        log.Printf("unexpected: %v", err)
    }
    return
}
fmt.Println(refund.RefundAmountCents)
```

The full hierarchy:

| HTTP | Concrete type | When |
| --- | --- | --- |
| 400 / 422 | `*ValidationError` | Request body or query parameters fail schema validation. |
| 401 | `*AuthError` | Missing, malformed, or revoked secret key. |
| 403 | `*ForbiddenError` | Key pair is frozen, or the caller lacks the required RBAC scope. |
| 404 | `*NotFoundError` | Resource does not exist or is not visible to the caller. |
| 409 | `*ConflictError` | Conflicting state (e.g. refund of an already-refunded donation). |
| 410 | `*GoneError` | Session expired or terminally failed. |
| 429 | `*RateLimitError` | Per-(key, IP) rate limit exceeded. Carries `RetryAfter time.Duration`. |
| 502 | `*BadGatewayError` | Upstream payment gateway error. |
| 503 | `*ServiceUnavailableError` | Required platform configuration missing. |
| Other | `*APIError` | Catch-all base type. |

All concrete types embed `*APIError`, so `errors.As(err, &apiErr)` always works against the base type.

`*APIError` exposes:

- `StatusCode int`
- `Code string` — stable, machine-readable identifier
- `Message string`
- `Details map[string]any`
- `RequestID string`

`*RateLimitError` additionally exposes `RetryAfter time.Duration` parsed from the `Retry-After` response header (seconds or HTTP-date both supported).

### `errors.Is` for webhook verification sentinels

The webhook verifier returns errors that wrap one of three exported sentinel values. Because they are `error` values (not types), the right tool is `errors.Is`, which walks the chain comparing identity:

```go
import (
    "errors"

    donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

evt, err := donationsembed.VerifyWebhook(body, signatureHeader, secret)
if err != nil {
    switch {
    case errors.Is(err, donationsembed.ErrSignatureMalformed):
        // The Flock-Signature header itself was missing parts or
        // had a malformed shape. Almost always a misconfigured
        // proxy / API gateway in front of your handler.
        return http.StatusBadRequest

    case errors.Is(err, donationsembed.ErrTimestampOutOfRange):
        // The signed timestamp is older than the replay window
        // (default 5 minutes). Either an actual replay attack
        // OR a clock-skew issue between your server and ours.
        return http.StatusUnauthorized

    case errors.Is(err, donationsembed.ErrSignatureMismatch):
        // The signature does not match the body using your
        // configured secret. Either the wrong secret, or the
        // body bytes were rewritten (re-marshaled JSON, gzip
        // middleware that mutated the payload, etc).
        return http.StatusUnauthorized

    default:
        // Should never happen — the verifier returns one of
        // the three sentinels for every failure mode.
        return http.StatusInternalServerError
    }
}
```

Production handlers should collapse `ErrTimestampOutOfRange` and `ErrSignatureMismatch` into a single `401` response — never confirm to the caller which check failed (that detail leaks information useful for forging requests). The `switch` above keeps them separate purely so your server-side logs can distinguish them; the HTTP status code returned to the caller is the same.

### Cheat-sheet: which helper for which error?

```go
// API client error → errors.As → typed pointer.
var rl *donationsembed.RateLimitError
if errors.As(err, &rl) {
    time.Sleep(rl.RetryAfter)
}

// Webhook sentinel → errors.Is → exported value.
if errors.Is(err, donationsembed.ErrSignatureMismatch) {
    return http.StatusUnauthorized
}

// Catch-all base type → errors.As against *APIError.
var apiErr *donationsembed.APIError
if errors.As(err, &apiErr) {
    log.Printf("api error: status=%d code=%s rid=%s", apiErr.StatusCode, apiErr.Code, apiErr.RequestID)
}
```

If you wrap the SDK's errors in your own (`fmt.Errorf("processing donation: %w", err)`), both helpers continue to work — they walk the wrapped chain.

## Retry behaviour and idempotency

The default `*Client` retries 5xx and transient network errors three times with exponential backoff and jitter. `Retry-After` (seconds or HTTP-date) is honoured exactly on `429`. Override with options:

```go
c, _ := donationsembed.New(os.Getenv("FLOCK_SECRET_KEY"),
    donationsembed.WithRetries(0),                       // disable retries
    donationsembed.WithTimeout(5*time.Second),           // shorter per-request timeout
)
```

Or bring your own `*http.Client`:

```go
my := &http.Client{
    Timeout:   60 * time.Second,
    Transport: myInstrumentedTransport,
}
c, _ := donationsembed.New(os.Getenv("FLOCK_SECRET_KEY"),
    donationsembed.WithHTTPClient(my),
)
```

Mutating endpoints (`RefundDonation`, `CancelRecurring`) accept a `WithIdempotencyKey` per-call option that sends the `Idempotency-Key` HTTP header. Replays return the original response without performing the side effect a second time.

```go
key := donationsembed.IdempotencyKey("refund")
// → "refund-1f2dab36-2a55-4f11-bdc8-2a2a4a95b001"
//
// Note: the Go SDK joins the use-case prefix with "-" (the TypeScript
// and Python SDKs use ":"). Either separator is accepted by the
// Idempotency-Key HTTP header — the prefix is purely for grouping in
// observability tools.
```

## Examples

The SDK ships three runnable examples under `examples/`:

- `examples/verify_webhook/` — HTTP server that verifies and dispatches each event type.
- `examples/refund_donation/` — CLI that issues a full or partial refund with an idempotency key.
- `examples/stream_recurring/` — paginates the entire recurring schedule list and prints each row.

```bash
go run ./examples/verify_webhook
go run ./examples/refund_donation -donation 8a1b9c4d-1234-4321-9abc-def012345678 -amount 1000
go run ./examples/stream_recurring -status active
```

## Thread safety

A `*Client` is safe for concurrent use across goroutines once constructed. Per-call options (`WithIdempotencyKey`, `WithHeader`, …) are positional arguments to each method; they never mutate `Client` state.

## Versioning

Tagged with semver. The `Version` constant is emitted in the `User-Agent` header. Breaking changes ship in major releases only; struct fields may grow in minor releases (additive only).

## Next steps

- [Webhooks](../webhooks) — event catalog, signing, retries, replay protection.
- [API Reference](../api-reference) — every endpoint, every request and response shape.
- [Compliance & Security](../compliance) — PCI scope and customer obligations.
