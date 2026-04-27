# 1st Flock Donations Embed — Go SDK

Server-side Go SDK for the 1st Flock Donations Embed API. Standard library only, zero third-party dependencies. Typed methods for every Customer SDK endpoint, plus a constant-time HMAC-SHA256 webhook signature verifier.

[![Go Reference](https://pkg.go.dev/badge/gitlab.com/1st-flock/donations/go/donations-embed.svg)](https://pkg.go.dev/gitlab.com/1st-flock/donations/go/donations-embed)
[![Go Report Card](https://goreportcard.com/badge/gitlab.com/1st-flock/donations/go/donations-embed)](https://goreportcard.com/report/gitlab.com/1st-flock/donations/go/donations-embed)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

## Install

```bash
go get gitlab.com/1st-flock/donations/go/donations-embed@v1.0.0
```

Requires **Go 1.22 or later**. The SDK has no third-party dependencies — only the Go standard library.

## Quickstart

```go
package main

import (
    "context"
    "fmt"
    "log"
    "os"

    donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

func main() {
    c, err := donationsembed.New(os.Getenv("FLOCK_SECRET_KEY"))
    if err != nil {
        log.Fatal(err)
    }

    page, err := c.ListDonations(context.Background(), &donationsembed.ListDonationsParams{Limit: 25})
    if err != nil {
        log.Fatal(err)
    }
    for _, d := range page.Donations {
        fmt.Println(d.ConfirmationID, d.GrossAmountCents, d.Status)
    }
}
```

Run this against a sandbox key (`sk_test_…`) and any donation made through the embed (e.g. with sandbox card `4111 1111 1111 1111`, exp `10/29`, CVV `123`) shows up here within a few seconds.

## Configuration

Generate keys in the 1st Flock account portal under **Donations Setup → Embed Keys** ([full guide](https://1stflock.com/developers/donations-embed/)). The server SDK requires a **secret** key:

- **Secret keys** (`sk_live_…`, `sk_test_…`) — server-only. Never embed a secret key in a client-rendered binary or any code that runs on a donor's device.
- **Webhook signing secret** — issued separately when you create or rotate a webhook endpoint. Used by `VerifyWebhook` to authenticate inbound deliveries. Store alongside the secret key.

`New` rejects publishable keys (`pk_…`) at construction time with a clear error so misconfiguration surfaces synchronously rather than as a confusing 401.

```go
c, err := donationsembed.New(os.Getenv("FLOCK_SECRET_KEY"),
    donationsembed.WithBaseURL("https://api.sandbox.1stflock.com"), // also auto-resolved by sk_test_ prefix
    donationsembed.WithTimeout(15 * time.Second),
    donationsembed.WithRetries(3),
    donationsembed.WithLogger(os.Stderr),
)
```

A `*Client` is safe for concurrent use across goroutines once constructed. Per-call options (`WithIdempotencyKey`, `WithHeader`) are passed positionally to each method and never mutate `Client` state.

## Test mode

Pass a sandbox key (`sk_test_…`) — the SDK routes to the sandbox cluster automatically based on the `_test_` prefix. No real money moves. Same code path, same wire format, same webhook events. Donations show up in the hub with a **TEST** badge and never appear in the production ledger.

## Common tasks

### List + paginate donations

```go
ctx := context.Background()
var cursor string
for {
    page, err := c.ListDonations(ctx, &donationsembed.ListDonationsParams{
        Cursor: cursor,
        Limit:  200,
    })
    if err != nil {
        return err
    }
    for _, d := range page.Donations {
        if err := syncToLedger(d); err != nil {
            return err
        }
    }
    if page.NextCursor == nil {
        break
    }
    cursor = *page.NextCursor
}
```

Filter by fund or donor email:

```go
buildingOnly, _ := c.ListDonations(ctx, &donationsembed.ListDonationsParams{FundID: "general"})
samsHistory, _ := c.ListDonations(ctx, &donationsembed.ListDonationsParams{DonorEmail: "sam@example.com"})
```

### Fetch a single donation

```go
d, err := c.GetDonation(ctx, "8a1b9c4d-1234-4321-9abc-def012345678")
if err != nil {
    return err
}
fmt.Println(d.ConfirmationID, d.GrossAmountCents)
```

Cross-organization access deliberately collapses to `404` (`*NotFoundError`) so you cannot use the API to confirm whether a UUID belongs to another tenant.

### Refund a donation

```go
key := donationsembed.IdempotencyKey("refund")
amt := int64(1000)
reason := "Donor adjustment"
resp, err := c.RefundDonation(ctx, donationID,
    &donationsembed.RefundParams{
        AmountCents: &amt,
        Reason:      &reason,
    },
    donationsembed.WithIdempotencyKey(key),
)
if err != nil {
    return err
}
fmt.Println(resp.ProcessorRefundID, resp.RefundAmountCents)
```

`IdempotencyKey("refund")` returns a tagged UUID like `"refund-1f2dab36-2a55-4f11-bdc8-2a2a4a95b001"`. Replays of the same key return the original response without re-contacting the gateway.

### List + cancel recurring schedules

```go
page, err := c.ListRecurring(ctx, &donationsembed.ListRecurringParams{
    Status: donationsembed.RecurringStatusActive,
    Limit:  100,
})
if err != nil {
    return err
}
for _, r := range page.Recurring {
    if donorOptedOut(r.DonorEmail) {
        if _, err := c.CancelRecurring(ctx, r.ID,
            donationsembed.WithIdempotencyKey(donationsembed.IdempotencyKey("cancel-recurring")),
        ); err != nil {
            return err
        }
    }
}
```

### Fire a synthetic webhook (integration test)

```go
result, err := c.TestWebhook(ctx, donationsembed.EventDonationCompleted)
if err != nil {
    return err
}
fmt.Println("test event id:", result.EventID)
```

The synthetic event's `data.object.synthetic` flag is set so downstream code can branch on it.

## Webhook verification

Verify every inbound delivery with `VerifyWebhook` — constant-time HMAC-SHA256 comparison plus a 5-minute timestamp tolerance to defeat replays.

```go
import (
    "errors"
    "io"
    "log"
    "net/http"

    donationsembed "gitlab.com/1st-flock/donations/go/donations-embed"
)

func handler(secret []byte) http.HandlerFunc {
    return func(w http.ResponseWriter, r *http.Request) {
        body, err := io.ReadAll(r.Body)
        if err != nil {
            http.Error(w, "read body", http.StatusBadRequest)
            return
        }

        evt, err := donationsembed.VerifyWebhook(body, r.Header.Get("Flock-Signature"), secret)
        if err != nil {
            // Always 401 — never confirm which check failed.
            switch {
            case errors.Is(err, donationsembed.ErrSignatureMismatch),
                errors.Is(err, donationsembed.ErrTimestampOutOfRange),
                errors.Is(err, donationsembed.ErrSignatureMalformed):
                http.Error(w, "bad signature", http.StatusUnauthorized)
            default:
                http.Error(w, "bad request", http.StatusBadRequest)
            }
            return
        }

        switch evt.Type {
        case donationsembed.EventDonationCompleted:
            don, _ := evt.DonationData()
            // Persist don.ConfirmationID, don.GrossAmountCents, etc.
            _ = don
        case donationsembed.EventDonationRefunded:
            ref, _ := evt.DonationRefundedData()
            // Update ledger with ref.RefundAmountCents.
            _ = ref
        case donationsembed.EventKeyFrozen:
            kd, _ := evt.KeyData()
            log.Printf("key frozen: %s reason=%s", kd.KeyPairID, kd.Reason)
        }
        w.WriteHeader(http.StatusNoContent)
    }
}
```

Pass the **exact body bytes** the platform delivered. The signature is computed over `<unix_ts>.<raw_body>` — re-marshaling the JSON before verifying drops the signature on the floor.

`VerifyWebhook` returns one of three sentinel errors on signature failure (`ErrSignatureMismatch`, `ErrTimestampOutOfRange`, `ErrSignatureMalformed`); compare with `errors.Is`. A `VerifyWebhookAt` variant takes an explicit `time.Time` for testing.

### Dedup by Flock-Event-Id

Webhook delivery is at-least-once. Persist `evt.ID` (also exposed as the `Flock-Event-Id` HTTP header) and short-circuit re-deliveries.

## Errors

Every API failure surfaces as a typed error. Pivot via `errors.As`, never on a raw status code:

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

| HTTP | Concrete type |
| --- | --- |
| 400 / 422 | `*ValidationError` |
| 401 | `*AuthError` |
| 403 | `*ForbiddenError` |
| 404 | `*NotFoundError` |
| 409 | `*ConflictError` |
| 429 | `*RateLimitError` (`RetryAfter time.Duration`) |
| 502 | `*BadGatewayError` |
| 503 | `*ServiceUnavailableError` |
| Other | `*APIError` |

All concrete types embed `*APIError`, so `errors.As(err, &apiErr)` always works against the base type.

## Full documentation

The full reference — every endpoint, every error code, the webhook event catalogue with payload schemas, and operations guidance — lives at [1stflock.com/developers/donations-embed/](https://1stflock.com/developers/donations-embed/).

## Vendor neutrality

This SDK never names the underlying payment processor, bank-link service, or any other third-party vendor in customer-facing strings. Donations carry vendor-neutral identifiers (`ProcessorTransactionID`, `ProcessorRefundID`, `ProcessorSubscriptionID`); errors route through 1st Flock's own taxonomy. The underlying integrations are an implementation detail and may change without notice — your code never has to.

## License

MIT — see [LICENSE](./LICENSE).

## Reporting issues

File issues at [gitlab.com/1st-flock/donations/-/issues](https://gitlab.com/1st-flock/donations/-/issues) with the label `donations-embed-go`.
