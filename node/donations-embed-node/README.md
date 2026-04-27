# @1st-flock/donations-embed-node

Server-side Node SDK for the 1st Flock Donations Embed API. Provides:

- A typed `Client` for the Customer SDK endpoints (donations, recurring, webhook test).
- A constant-time HMAC-SHA256 webhook verifier (`verifyWebhook`) that returns a parsed, discriminated event union.
- An `idempotencyKey` helper for the `Idempotency-Key` HTTP header.
- A typed error hierarchy (`AuthError`, `RateLimitError`, `WebhookSignatureError`, …) so caller code can branch on type rather than parsing status codes.

The SDK ships **zero runtime dependencies** — it relies on Node 18+'s native `fetch` and `crypto`. It builds as both ESM and CJS so it works in modern Node, Bun, Deno (with a Node compat shim), and legacy CommonJS callers.

## Installation

```sh
pnpm add @1st-flock/donations-embed-node
# or
npm install @1st-flock/donations-embed-node
# or
yarn add @1st-flock/donations-embed-node
```

Requires Node 18.17 or newer.

## Quickstart

```ts
import { Client, verifyWebhook } from "@1st-flock/donations-embed-node";

const client = new Client({ apiKey: process.env.FLOCK_SECRET_KEY! });

// List the most recent donations.
const page = await client.listDonations({ limit: 25 });
for (const donation of page.donations) {
  console.log(donation.id, donation.gross_amount_cents);
}

// Refund a donation in full.
const refund = await client.refundDonation("8a1b9c4d-...");
console.log(refund.refund_amount_cents);

// Verify an inbound webhook delivery.
const event = verifyWebhook(rawBody, request.headers["flock-signature"], secret);
switch (event.type) {
  case "donation.completed":
    enqueueReceipt(event.data.object); // typed: DonationEventObject
    break;
  case "donation.refunded":
    reverseReceipt(event.data.object); // typed: DonationRefundedEventObject
    break;
}
```

## API surface

### `new Client(options)`

| Option     | Type     | Default                       | Notes                                                                   |
| ---------- | -------- | ----------------------------- | ----------------------------------------------------------------------- |
| `apiKey`   | string   | (required)                    | `sk_live_…` or `sk_test_…`. Publishable keys (`pk_…`) are rejected.     |
| `baseUrl`  | string   | `https://api.1stflock.com`    | Override for sandbox or self-hosted environments.                       |
| `fetch`    | function | `globalThis.fetch`            | Inject a custom `fetch` (test mocks, alternative runtimes).             |
| `retries`  | number   | `3`                           | Retries on 5xx + transient network errors. Original attempt is separate. |
| `timeout`  | number   | `30000`                       | Per-request timeout in milliseconds.                                     |
| `logger`   | object   | no-op                         | Anything with a `debug(message, ...args)` method (pino, winston, etc.). |

### Methods

```ts
client.listDonations({ cursor?, limit?, fundId?, donorEmail? })
client.getDonation(donationId)
client.refundDonation(donationId, { amountCents?, reason? }, { idempotencyKey? })
client.listRecurring({ cursor?, limit?, status? })
client.cancelRecurring(recurringId, { idempotencyKey? })
client.testWebhook(eventType?)
```

All methods return parsed JSON typed to the OpenAPI response schema. Errors are typed exceptions:

| Status | Class                      |
| ------ | -------------------------- |
| 400, 422 | `ValidationError`        |
| 401    | `AuthError`                |
| 403    | `ForbiddenError`           |
| 404    | `NotFoundError`            |
| 409    | `ConflictError`            |
| 410    | `GoneError`                |
| 429    | `RateLimitError` (carries `retryAfterSeconds`) |
| 502    | `BadGatewayError`          |
| 503    | `ServiceUnavailableError`  |
| other  | `ApiError`                 |

All API errors expose `statusCode`, `code`, `message`, `details`, and `requestId`.

### `verifyWebhook(body, signature, secret, options?)`

Synchronous, constant-time HMAC-SHA256 verifier. Returns a parsed `WebhookEvent` (a discriminated union) on success; throws one of:

- `WebhookFormatError` — header is malformed or body is not a recognized event shape.
- `WebhookTimestampError` — timestamp falls outside the 5-minute tolerance window (replay).
- `WebhookSignatureError` — no `v1=` digest matched under the supplied secret.

Pass the **raw bytes** the platform delivered — re-serializing the JSON will invalidate the signature.

For consumers that need ONLY the verifier (and don't want to load the API client surface), import from the dedicated subpath:

```ts
import { verifyWebhook } from "@1st-flock/donations-embed-node/webhooks";
```

### `idempotencyKey(usage?)`

Returns a UUID4-prefixed string suitable for the `Idempotency-Key` header. With a `usage` tag (`"refund"`, `"cancel-recurring"`, …) the key is grouped under that prefix so observability tooling can collapse related retries:

```ts
client.refundDonation(id, params, { idempotencyKey: idempotencyKey("refund") });
```

## Examples

The `examples/` directory ships three runnable scripts:

- `verify-webhook.ts` — Express middleware that verifies an inbound delivery and branches per event type.
- `refund-donation.ts` — CLI script that refunds a donation by ID.
- `stream-recurring.ts` — Cursor-paginated dump of every recurring schedule.

Run with `node --import tsx examples/<script>.ts` (or `tsc && node dist/...`).

## Cross-SDK compatibility

The webhook verifier is byte-compatible with the platform-side signer and with the Python and Go SDKs. The canonical fixtures in `tests/fixtures/webhook-events.ts` mirror the equivalent fixtures in the sibling SDKs so a signature produced by any one of them verifies under the others.

## License

UNLICENSED — internal 1st Flock library.
