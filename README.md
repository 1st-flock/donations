# 1st Flock Donations SDK

Embeddable donation flow for churches and non-profits. Drop a single `<flock-donate>`
web component into any page to accept one-time and recurring gifts — card or bank
(ACH) — with fund allocation, fee-cover, recurring schedules, and a themeable UI.
Server-side SDKs for Node and Python handle the API and webhook verification.

[![donations-embed](https://img.shields.io/npm/v/@1st-flock/donations-embed?label=%401st-flock%2Fdonations-embed)](https://www.npmjs.com/package/@1st-flock/donations-embed)
[![donations-embed-react](https://img.shields.io/npm/v/@1st-flock/donations-embed-react?label=%401st-flock%2Fdonations-embed-react)](https://www.npmjs.com/package/@1st-flock/donations-embed-react)
[![donations-embed-node](https://img.shields.io/npm/v/@1st-flock/donations-embed-node?label=%401st-flock%2Fdonations-embed-node)](https://www.npmjs.com/package/@1st-flock/donations-embed-node)
[![PyPI](https://img.shields.io/pypi/v/onefirstflock-donations-embed?label=onefirstflock-donations-embed)](https://pypi.org/project/onefirstflock-donations-embed/)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

## Packages

| Package | Registry | Use it for |
| --- | --- | --- |
| [`@1st-flock/donations-embed`](https://www.npmjs.com/package/@1st-flock/donations-embed) | npm | The `<flock-donate>` browser web component — the donation flow itself. Framework-agnostic; inline / modal / drawer. |
| [`@1st-flock/donations-embed-react`](https://www.npmjs.com/package/@1st-flock/donations-embed-react) | npm | React wrapper — `<FlockDonate>` with idiomatic props and typed event handlers. |
| [`@1st-flock/donations-embed-node`](https://www.npmjs.com/package/@1st-flock/donations-embed-node) | npm | Server-side Node SDK — typed API client + HMAC webhook verifier. |
| [`onefirstflock-donations-embed`](https://pypi.org/project/onefirstflock-donations-embed/) | PyPI | Server-side Python SDK — typed client, webhook signature verification, event models. |

Every package ships from this repository at a matched version and is published on tag.

## Quick start

### 1. CDN — any HTML page, no build step

The fastest path to a working donor flow. Start in **sandbox** — load the bundle from
the sandbox host and pair it with a `pk_test_…` key:

```html
<flock-donate
  publishable-key="pk_test_8xK2zQ9m2nP4rT5vX7yZ"
  mode="inline"
></flock-donate>
<script type="module" src="https://sandbox.payments.1stflock.com/v1.js"></script>
```

Open the page, walk the flow, and pay with sandbox card `4111 1111 1111 1111`,
exp `10/29`, CVV `123`. You'll get a confirmation ID like `don_8a1b9c4d`, and the
gift shows up in your 1st Flock hub within seconds with a **TEST** badge — no real
money moves.

**Going live** is two coordinated changes: point the script at the **live** host and
swap in your `pk_live_…` key.

```html
<script type="module" src="https://payments.1stflock.com/v1.js"></script>
```

The host and the key prefix are paired, and the SDK enforces it: loading the **live**
host with a `pk_test_…` key (or the **sandbox** host with a `pk_live_…` key) throws on
mount with a clear message, so a mismatched copy-paste can never quietly run in the
wrong environment.

### 2. Bundler / TypeScript

```bash
npm install @1st-flock/donations-embed
```

```ts
import "@1st-flock/donations-embed"; // side-effect import registers <flock-donate>
```

```html
<flock-donate publishable-key="pk_test_8xK2zQ9m2nP4rT5vX7yZ"></flock-donate>
```

### 3. React

```bash
npm install @1st-flock/donations-embed @1st-flock/donations-embed-react
```

```tsx
import { FlockDonate } from "@1st-flock/donations-embed-react";

export function GivePage() {
  return (
    <FlockDonate
      publishableKey="pk_test_8xK2zQ9m2nP4rT5vX7yZ"
      mode="inline"
      onComplete={(detail) => console.log("Gift complete:", detail.confirmationId)}
    />
  );
}
```

In Next.js App Router, add `"use client"` — the component touches
`window.customElements`, which isn't available during server rendering.

### 4. Server — verify webhooks

Never put a secret key or webhook secret in a browser. Handle those server-side.

```ts
// Node
import express from "express";
import { verifyWebhook, WebhookError } from "@1st-flock/donations-embed-node";

app.post("/webhooks/flock", express.raw({ type: "application/json" }), (req, res) => {
  try {
    const event = verifyWebhook(req.body, req.header("flock-signature")!, process.env.FLOCK_WEBHOOK_SECRET!);
    // handle event.type …
    res.sendStatus(200);
  } catch (err) {
    if (err instanceof WebhookError) return res.sendStatus(401);
    throw err;
  }
});
```

```python
# Python
from onefirstflock_donations_embed import verify_webhook, WebhookError

@app.post("/webhooks/flock")
async def flock_webhook(request):
    try:
        event = verify_webhook(await request.body(), request.headers["flock-signature"], WEBHOOK_SECRET)
    except WebhookError:
        return Response(status_code=401)
    # handle event.type …
    return Response(status_code=200)
```

## Keys, test vs. live

The embed needs exactly one thing to render: a **publishable key**. Generate keys in
the 1st Flock account portal under **Donations Setup → Embed Keys**.

- **Publishable** (`pk_live_…` / `pk_test_…`) — safe to ship to a browser. Scoped to an
  origin allowlist, so a leaked publishable key can't be used from a domain you don't control.
- **Secret** (`sk_live_…` / `sk_test_…`) — server-side only, for the Node/Python SDKs and
  webhook signing. **Never** ship a secret key to a browser.

Environment is chosen by the **host you load from**, and the key prefix must match it:

| Environment | Load from | Pair with |
| --- | --- | --- |
| Sandbox | `https://sandbox.payments.1stflock.com/v1.js` | `pk_test_…` |
| Live | `https://payments.1stflock.com/v1.js` | `pk_live_…` |

Sandbox routes to a test cluster — simulated cards and ACH, real webhook deliveries,
gifts badged **TEST** and kept out of the production ledger. The SDK throws on mount if
the host and key prefix don't match, so you can't accidentally run test keys in production
or vice-versa.

## CDN & versioning

Each environment host serves the same three URL classes (`payments.1stflock.com` shown;
`sandbox.payments.1stflock.com` is identical):

| URL | What it is |
| --- | --- |
| `https://payments.1stflock.com/v1.js` | **Major-version alias** — always the latest `1.x` release. Recommended for most sites; picks up patches automatically. |
| `https://payments.1stflock.com/v1.3.3/donations-embed.js` | **Pinned** to an exact version. Immutable. |
| `https://payments.1stflock.com/sri/v1.3.3.json` | Subresource Integrity metadata (`{ integrity, size_bytes, algorithm, … }`) for that exact version. |

For strict Content-Security-Policy or supply-chain requirements, pin to an exact
version and add the SRI hash from the matching `/sri/…` file:

```html
<script
  type="module"
  src="https://payments.1stflock.com/v1.3.3/donations-embed.js"
  integrity="sha384-77ho1Y9fH4MDaqEDhX45l1A8IR/ZIl5GbGqT8F9X/nmlbgsV3BAPYdMGRDdqwlx8"
  crossorigin="anonymous"
></script>
```

(The `integrity` value is published in `https://payments.1stflock.com/sri/v1.3.3.json`
and changes with every version — pin the two together.)

> **Legacy host.** An older single-host bundle at `https://embed.1stflock.com/v1.js`
> still resolves and serves the same bytes, but it does **not** enforce the host/key
> pairing (the key prefix alone decides the environment there). It is slated for
> retirement — new integrations should use the `payments` / `sandbox.payments` hosts above.

## Documentation

Full reference — every `<flock-donate>` attribute, the theme-token catalogue, the
webhook event taxonomy, and integration recipes for WordPress / Squarespace / Wix /
Next.js — lives at **[1stflock.com/developers/donations-embed](https://1stflock.com/developers/donations-embed/)**.

Per-package guides:

- [Browser embed](./node/donations-sdk/README.md) — `@1st-flock/donations-embed`
- [React wrapper](./node/donations-sdk-react/README.md) — `@1st-flock/donations-embed-react`
- [Node server SDK](./node/donations-sdk-node/README.md) — `@1st-flock/donations-embed-node`
- [Python server SDK](./python/donations-embed/README.md) — `onefirstflock-donations-embed`

## Repository layout

```
node/
  donations-sdk/        # @1st-flock/donations-embed        (browser web component)
  donations-sdk-react/  # @1st-flock/donations-embed-react  (React wrapper)
  donations-sdk-node/   # @1st-flock/donations-embed-node   (server Node SDK)
python/
  donations-embed/      # onefirstflock-donations-embed     (server Python SDK)
cross-sdk-fixtures/     # shared fixtures asserting cross-SDK behavioural parity
smoke/                  # post-publish smoke tests against the published artifacts
workers/                # the CDN edge router that serves the versioned bundles
```

## Vendor neutrality

These SDKs never name the underlying payment processor, bank-link service, or any other
third-party vendor in customer-facing strings. Transactions carry vendor-neutral
identifiers (`processor_transaction_id`, `processor_refund_id`,
`processor_subscription_id`); failures route through 1st Flock's own message taxonomy.
The underlying integrations are an implementation detail and may change without notice —
your code never has to.

## License

[MIT](./LICENSE) © 1st Flock, LLC.

## Issues

File issues at [gitlab.com/1st-flock/donations/-/issues](https://gitlab.com/1st-flock/donations/-/issues).
