# Donations Embed E2E Smoke Suite

Automated proof that the runbook in `donations/E2E-RUNBOOK.md` actually works
end-to-end on every release. Three Playwright specs drive the same flow a
fresh church + a donor would experience:

1. `01-onboard-and-key.spec.ts` — Phases A + B: tenant + merchant approval +
   key issuance + webhook + verify-flow.
2. `02-embed-and-donate.spec.ts` — Phases C + D: embed loads against an
   allowlisted preview origin, donor walks the 8-step flow, $5 sandbox
   charge succeeds, in-embed success state shows, and main-api records the
   `donation.completed` webhook delivery for that donation within 60s,
   refused by its outbound guard because the local receiver is plain
   `http://127.0.0.1` (see below).
3. `03-reconcile.spec.ts` — Phase D server-side: the donation appears via
   `GET /v1/embed/donations` with the right amount + fund.

## Hard guarantees

- **Never against production.** The harness refuses to start if
  `STAGING_API_URL` does not contain the substring `staging` (or `localhost`
  for local-orchestrator mode). The check lives in `specs/_lib/guards.ts`
  and runs in `globalSetup`.
- **Never live keys.** Every key minted by the smoke is `environment=test`
  → returned as `pk_test_…` / `sk_test_…`. If a `pk_live_…` ever surfaces,
  the spec fails fast with `LiveKeyMintedError`.
- **Bounded amount.** All charges hardcoded to $5 (`AMOUNT_CENTS = 500`).
  An assertion in `specs/_lib/constants.ts` enforces ≤ $10.
- **Sandbox card only.** `4111 1111 1111 1111` exp `10/29` cvv `123`.
- **Idempotent.** `seed-test-tenant.sh` provisions a fresh org each run;
  `teardown-test-tenant.sh` runs in the spec `afterAll` to clean up.

## Why the webhook check stops at the delivery record

In `local` mode main-api runs inside the job and the orchestrator seeds the
church's webhook endpoint straight into the database, pointing at a local
receiver on `http://127.0.0.1`. main-api's outbound guard sends only to a
public HTTPS name on a public address, so it refuses that delivery, and it
must: an exception reachable from a black-box test would switch off the
protection in a deployed API. The smoke therefore asserts the delivery record
main-api writes (queued for this donation, refused with the reason the church
is shown, not retried). Delivery over the wire, and refusal at save time of
`http://127.0.0.1` or a name that resolves to a private address, are
main-api's own tests (`tests/unit/isolation/test_giving_webhooks_call_only_public_addresses.py`),
which go through the Hub's signed-in routes the smoke has no session for.

## Run modes

The smoke supports two backends, controlled by `SMOKE_MODE`:

### Mode 1: `local` (default)

Boots the existing main-api orchestrator
(`main-api/tests/integration/sandbox/_orchestrator.py`) on the local
machine. This is the same orchestrator the SDK validation drivers use, so
the contract under test is identical to what `pnpm -r test:e2e` exercises
inside the SDK repos.

**Requirements:**
- A local Postgres at `localhost:5433` (the test DB used by main-api).
- `main-api/.env` with the payment processor's platform API key and
  tokenization key (under the names main-api's settings and its sandbox
  orchestrator read) and `PLAID_*` set to **sandbox** values.
- Python 3.13 + `uv` installed.

**Run:**
```bash
SMOKE_MODE=local npm run smoke
```

The orchestrator is booted by `scripts/seed-test-tenant.sh local` which
writes `/tmp/donations-smoke-sandbox.json` (the descriptor with
`base_url`, `publishable_key`, `secret_key`, `signing_secret`,
`webhook_sink_path`, `fund_id`). Specs read this descriptor.

### Mode 2: `staging`

Drives the smoke against `STAGING_API_URL`. Requires a sandbox-only seed
endpoint on the staging API:

```
POST /v1/_sandbox/seed-test-org
Authorization: Bearer ${SMOKE_TENANT_SEED_TOKEN}
```

> **Status: NOT YET IMPLEMENTED.** This endpoint is a v1.0.x follow-up.
> Until it exists, `SMOKE_MODE=staging` will fail with a clear error. See
> `donations/E2E-RUNBOOK.md` Phase A6 for the documented gap.

**Run:**
```bash
SMOKE_MODE=staging npm run smoke
```

## Quickstart (local mode)

```bash
cd donations/smoke
cp .env.example .env
# .env defaults work out of the box for SMOKE_MODE=local

npm install
npx playwright install --with-deps chromium

npm run smoke
```

The first run takes ~3 min (Chromium download). Subsequent runs are ~90s.

## What each spec does

### `01-onboard-and-key.spec.ts`

| Step                                           | API call                                      | Assertion |
| ---------------------------------------------- | --------------------------------------------- | --------- |
| Spin up a tenant + approved merchant           | `seed-test-tenant.sh`                          | descriptor file written |
| Verify merchant boarding                       | `GET /v1/merchant/account`                    | `is_approved=true` |
| Mint a TEST key                                | `POST /v1/embed/keys`                         | response is `pk_test_*` + `sk_test_*` |
| Refuse to mint a LIVE key (negative test)      | `POST /v1/embed/keys` with `environment=live` (only against a deliberately un-approved tenant) | 409 `merchant_not_approved` (skipped in `local` mode because seed always sets approved) |
| Set allowed origins to localhost preview       | `PUT /v1/embed/keys/{id}/origins`             | reflected in subsequent GET |
| Configure webhook to local receiver            | `PUT /v1/embed/webhooks`                      | `signing_secret` returned |
| Run verify-flow                                | `POST /v1/embed/verify-flow`                  | `ok=true`, all 5 stages `passed` |

### `02-embed-and-donate.spec.ts`

| Step                                              | Mechanism                                            | Assertion |
| ------------------------------------------------- | ---------------------------------------------------- | --------- |
| Serve `fixtures/donor-page.html` on `localhost:5174` | Static HTTP server in `globalSetup`               | preview reachable |
| Visit page in Chromium                            | `page.goto("http://localhost:5174")`                 | `<flock-donate>` element registers |
| Walk amount → frequency → fund → cover-fees → donor → payment | Click sequence on shadow-DOM testids       | each step advances |
| Tokenize sandbox card                             | the processor's hosted card-field iframes inside the payment step | `card-token-status` becomes "Saved" |
| Confirm                                           | `POST /v1/embed/sessions/:id/confirm`               | `confirmation_id`, `donation_id` in response |
| Webhook delivery record                           | Read `embed_webhook_deliveries` in the job's Postgres (`psql`, `DB_*` env) for the donation's `evt_` id | refused with "Not sent: The address must start with https://. …", not retried, < 60s |

### `03-reconcile.spec.ts`

| Step                                  | API call                                     | Assertion |
| ------------------------------------- | -------------------------------------------- | --------- |
| List recent donations via SDK key     | `GET /v1/embed/donations` with `Bearer sk_test_*` | the just-made donation appears |
| Inspect allocations                   | `GET /v1/embed/donations/{id}`               | allocations array has the seed fund_id with $5 |
| Inspect webhook delivery (hub cohort) | (skipped in MVP — hub cohort needs a session token; covered by integration tests in main-api) | n/a |

## CI

Two jobs in `.github/workflows/ci.yml`:

- **`smoke:e2e:structural`** — fast (~60s). Compiles the spec TypeScript and
  enumerates the test list without driving a real flow. Runs on every release
  tag (it gates the publish jobs) and on pull requests and `main` pushes that
  touch `smoke/**`.

- **`smoke:e2e:full`** — runs in `SMOKE_MODE=local` against a freshly cloned
  `main-api` (cloned with the read-only CI reader GitHub App's token) and a
  postgres service container. Runs on every same-repository pull request and
  `main` push, and on demand (Actions → ci → Run workflow, **Run
  smoke:e2e:full**, optionally with a `main-api` branch). It gates.

  Its sandbox credentials (the payment processor's and Plaid's) are read at
  run time from AWS Secrets Manager with the job's own OIDC role; there are
  no copies in GitHub secrets. GitHub gives a fork's pull request no
  secrets or OIDC token, so a fork's pull request skips it.

```bash
./scripts/teardown-test-tenant.sh
```

## Adding new assertions

Each phase of the runbook should map to at least one spec. When the
backend gains a new surface (e.g. new webhook event type), add the
assertion to the relevant spec and a row to the crosswalk in
`donations/E2E-RUNBOOK.md`.
