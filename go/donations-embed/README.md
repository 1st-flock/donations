# 1st Flock Donations Embed — Go SDK

Server-side Go SDK for the [1st Flock Donations Embed](https://docs.1stflock.com/donations-embed) API. Authenticates with a secret key (`sk_live_…` / `sk_test_…`) and exposes typed methods for every endpoint in the Customer SDK cohort, plus a constant-time webhook signature verifier.

> Server-side only. Never embed a `sk_…` key in a client-rendered binary or any code that runs on a donor's device — the publishable key (`pk_…`) and the embeddable web component handle the browser flow.

## Install

```bash
go get gitlab.com/1st-flock/donations/go/donations-embed@v1.0.0
```

Requires **Go 1.22 or later**. The SDK has no third-party dependencies — only the standard library.

## Quick start

```go
package main

import (
    "context"
    "fmt"
    "log"

    donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

func main() {
    c, err := donationsembed.New("sk_test_…")
    if err != nil {
        log.Fatal(err)
    }

    page, err := c.ListDonations(context.Background(), &donationsembed.ListDonationsParams{Limit: 50})
    if err != nil {
        log.Fatal(err)
    }
    for _, d := range page.Donations {
        fmt.Println(d.ConfirmationID, d.GrossAmountCents)
    }
}
```

## Verifying webhooks

Every inbound delivery carries a `Flock-Signature` header. Verify it before doing anything else with the body — `VerifyWebhook` runs a constant-time HMAC-SHA256 check, enforces a 5-minute timestamp tolerance to defeat replays, and returns the parsed envelope.

```go
http.HandleFunc("/webhook", func(w http.ResponseWriter, r *http.Request) {
    body, err := io.ReadAll(r.Body)
    if err != nil {
        http.Error(w, "read body", http.StatusBadRequest)
        return
    }

    evt, err := donationsembed.VerifyWebhook(body, r.Header.Get("Flock-Signature"), secret)
    if err != nil {
        // Return 401 without logging which check failed — don't help attackers.
        http.Error(w, "bad signature", http.StatusUnauthorized)
        return
    }

    switch evt.Type {
    case donationsembed.EventDonationCompleted:
        don, _ := evt.DonationData()
        // Persist don.ConfirmationID, don.GrossAmountCents, etc.
    case donationsembed.EventDonationRefunded:
        ref, _ := evt.DonationRefundedData()
        // Update ledger with ref.RefundAmountCents.
    case donationsembed.EventKeyFrozen:
        kd, _ := evt.KeyData()
        // Page on-call: a key was auto-frozen by abuse protection.
        log.Printf("key frozen: %s reason=%s", kd.KeyPairID, kd.Reason)
    }
    w.WriteHeader(http.StatusNoContent)
})
```

> Pass the **exact** body bytes you received over the wire. The signature is computed over `<unix_ts>.<raw_body>` — if you decode + re-marshal the JSON before verifying, the bytes change and the signature will not match.

## Idempotent refunds

Refunds and recurring cancels are idempotent. Pair every retryable mutation with a stable `Idempotency-Key`:

```go
key := donationsembed.IdempotencyKey("refund")
amt := int64(1000)
resp, err := c.RefundDonation(ctx, donationID,
    &donationsembed.RefundParams{AmountCents: &amt},
    donationsembed.WithIdempotencyKey(key),
)
```

If the call times out or the network blips, retry with the same `key` — the server returns the original refund record without contacting the gateway again.

## Errors

Every API failure surfaces as a typed error. Pivot via `errors.As`, never on a status code:

```go
var ve *donationsembed.ValidationError
var rl *donationsembed.RateLimitError
switch {
case errors.As(err, &ve):
    log.Printf("invalid request: %s (details=%v)", ve.Message, ve.Details)
case errors.As(err, &rl):
    log.Printf("rate limited; retry after %v", rl.RetryAfter)
default:
    log.Printf("unexpected: %v", err)
}
```

| HTTP | Concrete type                  |
|------|--------------------------------|
| 400  | `*ValidationError`             |
| 401  | `*AuthError`                   |
| 403  | `*ForbiddenError`              |
| 404  | `*NotFoundError`               |
| 409  | `*ConflictError`               |
| 422  | `*ValidationError`             |
| 429  | `*RateLimitError` (`RetryAfter time.Duration`) |
| 502  | `*BadGatewayError`             |
| 503  | `*ServiceUnavailableError`     |
| other| `*APIError`                    |

All concrete types embed `*APIError`, so `errors.As(err, &apiErr)` always works against the base type.

## Retries

The default `*Client` retries `5xx` and `429` responses three times with exponential backoff + jitter. `Retry-After` (seconds or HTTP-date) is honoured exactly on `429`. Override with options:

```go
c, _ := donationsembed.New("sk_test_…",
    donationsembed.WithRetries(0),                  // disable retries
    donationsembed.WithTimeout(5*time.Second),      // shorter per-request timeout
    donationsembed.WithBaseURL("https://api.sandbox.1stflock.com"),
    donationsembed.WithLogger(os.Stderr),           // request log line per call
)
```

You can also bring your own `*http.Client`:

```go
my := &http.Client{Timeout: 60 * time.Second, Transport: myInstrumentedTransport}
c, _ := donationsembed.New("sk_test_…", donationsembed.WithHTTPClient(my))
```

## Endpoints

| Method                       | Endpoint                                     |
|------------------------------|----------------------------------------------|
| `ListDonations(ctx, params)` | `GET  /v1/embed/donations`                   |
| `GetDonation(ctx, id)`       | `GET  /v1/embed/donations/{id}`              |
| `RefundDonation(ctx, id, params, opts)` | `POST /v1/embed/donations/{id}/refund` |
| `ListRecurring(ctx, params)` | `GET  /v1/embed/recurring`                   |
| `CancelRecurring(ctx, id, opts)` | `POST /v1/embed/recurring/{id}/cancel`   |
| `TestWebhook(ctx, eventType, opts)` | `POST /v1/embed/webhooks/test`         |

## Examples

Three runnable examples ship with the SDK:

- `examples/verify_webhook/` — HTTP server that verifies + dispatches each event type
- `examples/refund_donation/` — CLI that issues a full or partial refund with an idempotency key
- `examples/stream_recurring/` — paginates the entire recurring schedule list and prints each row

```bash
go run ./examples/verify_webhook
go run ./examples/refund_donation -donation 8a1b9c4d-… -amount 1000
go run ./examples/stream_recurring -status active
```

## Thread safety

A `*Client` is safe for concurrent use across goroutines once constructed. Per-call options (`WithIdempotencyKey`, `WithHeader`, …) are passed positionally to each method and never mutate `Client` state.

## Versioning

Tagged with semver. The `Version` constant is emitted in the `User-Agent` header. Breaking changes ship in major releases only; struct fields may grow in minors (additive only).

## License

MIT — see [LICENSE](./LICENSE) at the module root. Use of the SDK is also
subject to the [1st Flock SDK terms of service](https://1stflock.com/legal/sdk-terms).
