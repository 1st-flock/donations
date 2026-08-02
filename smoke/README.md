# Donations Embed E2E Smoke Suite

Automated proof that the runbook in `donations/E2E-RUNBOOK.md` actually works
end-to-end on every release. Three Playwright specs drive the same flow a
fresh church + a donor would experience:

1. `01-onboard-and-key.spec.ts` — Phases A + B: tenant + merchant approval +
   key issuance + webhook + verify-flow.
2. `02-embed-and-donate.spec.ts` — Phases C + D: embed loads against an
   allowlisted preview origin, donor walks the 8-step flow, $5 sandbox
   charge succeeds, in-embed success state shows, `donation.completed`
   webhook lands at a local receiver within 60s.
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
- `main-api/.env` with `NMI_PARTNER_API_KEY`, `NMI_MERCHANT_SECURITY_KEY`,
  `NMI_MERCHANT_PUBLIC_KEY`, `PLAID_*` set to **sandbox** values.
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
| Tokenize sandbox card via Collect.js              | the processor's hosted collection script iframe inside payment-step           | `card-token-status` becomes "Saved" |
| Confirm                                           | `POST /v1/embed/sessions/:id/confirm`               | `confirmation_id`, `donation_id` in response |
| Wait for `donation.completed` webhook             | Poll local receiver JSONL for matching event_type   | event arrives < 60s |

### `03-reconcile.spec.ts`

| Step                                  | API call                                     | Assertion |
| ------------------------------------- | -------------------------------------------- | --------- |
| List recent donations via SDK key     | `GET /v1/embed/donations` with `Bearer sk_test_*` | the just-made donation appears |
| Inspect allocations                   | `GET /v1/embed/donations/{id}`               | allocations array has the seed fund_id with $5 |
| Inspect webhook delivery (hub cohort) | (skipped in MVP — hub cohort needs a session token; covered by integration tests in main-api) | n/a |

## CI

Two GitLab jobs in `donations/.gitlab-ci.yml`:

- **`smoke:e2e:structural`** — fast (~60s). Compiles the spec TypeScript and
  enumerates the test list without driving a real flow. Runs on every release
  tag (gates `publish:*` jobs via `needs:`) and on MR/main pushes that touch
  `smoke/**/*`.

- **`smoke:e2e:full`** — runs in `SMOKE_MODE=local` against a freshly cloned
  `main-api` (via `CI_JOB_TOKEN`) and a postgres service container. Triggers:
  every MR + main push + schedule + manual. Currently `allow_failure: true`
  until one passing main run is observed, then it can be flipped to a hard
  gate. NOT required for publish.

  **One-time operator setup** for `smoke:e2e:full`:

  1. **`AWS_ROLE_ARN` CI/CD variable** — Settings → CI/CD → Variables,
     add as Masked + Protected. Value:
     `arn:aws:iam::<account-id>:role/ci-cd/gitlab-ci-ecs-deployer`
     (the OIDC-trusted role defined in `infrastructure/src/iam.tf`).
     The job assumes this role via GitLab OIDC, then pulls the
     `the payment processor/credentials-dev` and `plaid/credentials-dev` secrets from
     AWS Secrets Manager (defined in `infrastructure/src/secrets.tf`)
     and re-shapes their JSON keys into the env-var names the
     orchestrator expects. See `.env.example` for the JSON-key →
     env-var mapping.

  2. **Infrastructure prerequisite** — the role's inline policy
     (`gitlab_ci_ecs` in `infrastructure/src/iam.tf`) must additionally
     grant `secretsmanager:GetSecretValue` and `secretsmanager:DescribeSecret`
     on the two sandbox secret ARNs. Without that grant the secrets-fetch
     step 403s. Apply via a separate PR in the infrastructure repo.

  3. **(Optional)** Add a CI/CD schedule. Settings → CI/CD → Schedules →
     New schedule. Recommended cron: `0 7 * * *` UTC (03:00 ET nightly).

  4. **(After verifying)** Once one full passing run is observed on `main`,
     drop `allow_failure: true` from `smoke:e2e:full`'s rules to make this
     a hard gate.

## Cleanup

`scripts/teardown-test-tenant.sh` is idempotent. It SIGTERMs the
orchestrator and deletes the descriptor file. Specs call it in `afterAll`.
If a run is killed, manually:

```bash
./scripts/teardown-test-tenant.sh
```

## Adding new assertions

Each phase of the runbook should map to at least one spec. When the
backend gains a new surface (e.g. new webhook event type), add the
assertion to the relevant spec and a row to the crosswalk in
`donations/E2E-RUNBOOK.md`.
