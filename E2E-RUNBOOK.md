# 1st Flock Donations Embed — End-to-End Runbook (v1.0.0)

This runbook walks an operator through the **complete happy path** from a brand
new church signing up at 1st Flock to a $5 donation appearing in that church's
processor sandbox merchant settlement report. It is the same flow the automated
smoke test in `donations/smoke/` exercises on every release tag.

**Estimated total time**

| Mode                                                | Time              |
| --------------------------------------------------- | ----------------- |
| Sandbox (auto-approved underwriting, fast-path)     | **~30 minutes**   |
| Production (real processor underwriting, real bank docs)  | **~2 business days** |

**Roles**

| Role            | What they do                                                          |
| --------------- | --------------------------------------------------------------------- |
| Church admin    | Phases A–B: signs up, submits processor application, mints embed keys       |
| Web developer   | Phase C: drops the `<flock-donate>` snippet into the church's site    |
| Donor           | Phase D: visits a donate page, fills out the form, gives $5           |
| Bookkeeper      | Phase E: confirms settlement + reconciles to a fund                   |

**Conventions**

- Every step lists the **exact URL/screen** to interact with, the **expected
  response**, common **failure modes**, and the corresponding **smoke-test
  assertion** that proves this step still works on every release.
- URLs below assume the **production** suite (`*.1stflock.com`). For staging,
  substitute `*-staging.1stflock.com` and ensure `STAGING_*` env vars in
  `donations/smoke/.env.example` are set.
- All sandbox card flows use the canonical processor test PAN
  `4111 1111 1111 1111`, exp `10/29`, CVV `123`.

---

## Phase A — Account setup (church admin)

### A1. Sign up

- **URL**: `https://account.1stflock.com` (the SSO entry; click "Create account").
- **Expected**: After verifying email + setting password, you land on the SSO
  hub. Tiles appear for every product the org subscribes to.
- **Common failure**: Stuck on SSO without a Donations tile → org has no
  Donations subscription. See A2.
- **Smoke test**: `01-onboard-and-key.spec.ts` skips the live SSO flow and
  uses `scripts/seed-test-tenant.sh` to provision an admin + tenant directly
  via the orchestrator (no real Cognito calls). This is intentional: the SSO
  signup is shared infrastructure validated independently.

### A2. Activate the Donations subscription tier

- **URL**: `https://hub.1stflock.com/billing` → "Add product" → choose
  "Donations" → confirm pricing.
- **Expected**: A "Donations Setup" entry appears in the left nav within ~10s.
- **Common failure**: 403 on the billing page → user lacks `billing.write`
  RBAC. Promote the user in `Hub → Access Control → Groups`.
- **Smoke test**: orchestrator seeds a fully-provisioned tenant; the test
  asserts the Donations Setup nav item is visible after auth completes.

### A3. Open Donations Setup

- **URL**: `https://hub.1stflock.com/donations-setup`
- **Expected**: A multi-card page with sections for "Merchant Application",
  "Embed Keys" (locked until merchant is approved), "Processing Rates",
  "Customization", "Preview".
- **Smoke test**: navigates to `/donations-setup`, asserts
  `data-testid="embed-keys-section-header"` and
  `data-testid="embed-keys-locked-banner"` are both present pre-approval.

### A4. Submit processor sub-merchant application

- **URL**: still `/donations-setup` → scroll to "Merchant Application" card →
  click "Start Application" → multi-step form.
- **Required fields**: legal entity name, EIN (tax-id), business banking
  routing + account, business address, beneficial owner(s) info, contact
  phone + email, business website.
- **Backend**: `PUT /v1/merchant/application` populates structured fields,
  then `POST /v1/merchant/onboarding` submits to the processor.
- **Expected**: green toast "Application submitted for underwriting".
  Merchant Application card transitions to status `submitted` → `under_review`.
- **Common failure**:
  - 400 `church_not_found` → the user's session has no `church_id`. Log out
    and back in.
  - 409 from the processor on banking validation → routing number or DDA failed
    pre-screen. Re-enter exactly as on a voided check.
- **Smoke test**: posts directly to `PUT /v1/merchant/application` with a
  fixture of valid sandbox data, then `POST /v1/merchant/onboarding`, asserts
  `application_status: submitted`.

### A5. Upload required documents

- **URL**: After A4, the form prompts for: voided check (PDF/PNG), driver's
  license of primary signer, EIN letter (Form SS-4), and any
  underwriter-requested addenda.
- **Backend**: `POST /v1/merchant/documents` with `doc_type` ∈
  `{Void Check, Driver License, Form SS4, 3 Months of Statements, Other}`.
- **Expected**: Each upload returns 200 with a doc id; the card lists every
  uploaded doc with type + filename.
- **Common failure**: 400 `invalid_doc_type` → the dropdown was bypassed
  (e.g. via direct API call) with a value not in `VALID_DOCUMENT_TYPES`
  (see `app/api/v1/endpoints/finance/connect.py` line ~780). Stick to the
  dropdown.
- **Smoke test**: skips doc upload in **sandbox** mode (processor sandbox
  auto-approves without docs); in **production** mode this is a manual ops
  step before the smoke can run.

### A6. Wait for underwriter approval — or fast-path in sandbox

**Production**: processor underwriting takes 1–2 business days. Wait for the
`application.merchant_boarded` webhook. The Merchant Application card flips
to `Approved · Charges Enabled · Payouts Enabled`.

**Sandbox fast-path**: The orchestrator
(`tests/integration/sandbox/_orchestrator.py`) seeds a `MerchantAccount`
directly with `onboarding_complete=True`, `charges_enabled=True`,
`payouts_enabled=True`, `approved_at=NOW()`. The smoke harness calls this
under the hood via `scripts/seed-test-tenant.sh`.

> **Gap (documented for v1.0.x follow-up)**: There is no public
> `POST /v1/_sandbox/seed-test-org` endpoint on staging. Smoke runs against
> staging today require either (a) running the orchestrator locally and
> targeting it, or (b) manual seeding through the staging shell. See the
> README at `donations/smoke/README.md` for the runbook.

### A7. Verify status

- **Where**: same Merchant Application card OR `GET /v1/merchant/account`.
- **Expected JSON shape**:
  ```json
  {
    "onboarding_complete": true,
    "charges_enabled": true,
    "payouts_enabled": true,
    "approved_at": "2026-04-27T17:00:00Z",
    "processor_application_id": "app_..."
  }
  ```
- **Smoke test**: `GET /v1/merchant/account`, asserts all three booleans true.

---

## Phase B — Embed key issuance

### B1. Open the Embed Keys section

- **URL**: `/donations-setup` → scroll to "Embed Keys" card.
- **Expected after A6**: card is unlocked. Two buttons: `+ New test key`
  and `+ New live key`. The locked banner from A3 is gone.
- **Common failure**: still locked → merchant approval webhook hasn't
  flipped `MerchantAccount.is_approved`. Refresh the page; if still locked,
  query `GET /v1/merchant/account` directly to confirm boarding.
- **Smoke test**: asserts `data-testid="embed-keys-locked-banner"` is
  **absent** and `data-testid="new-live-key-button"` is enabled.

### B2. Mint a live key

- **Action**: click `+ New live key` → dialog opens (`data-testid="create-key-dialog"`).
- **Fields**: Name (e.g. `"Main website"`).
- **Backend**: `POST /v1/embed/keys` with body
  `{"name": "Main website", "environment": "live"}`.
  Requires `donations.keys.write` RBAC plus a recent re-auth challenge
  (`X-Reauth-Challenge` header from `POST /v1/auth/re-authenticate` — the hub
  UI handles this automatically).
- **Expected response (201)**:
  ```json
  {
    "id": "uuid-...",
    "name": "Main website",
    "environment": "live",
    "publishable_key": "pk_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "secret_key": "sk_live_yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy",
    "sk_lookup_prefix": "sk_live_yyyyyyyy",
    "created_at": "2026-04-27T17:05:00Z"
  }
  ```
- **Common failures**:
  - **409 `merchant_not_approved`** → A6 not actually complete. Re-check
    `GET /v1/merchant/account.is_approved`. The hub UI also writes an
    `embed.key.create_blocked` row to the audit log (`embed.key.create_blocked`
    target_type `embed_key_pair`, metadata `{"reason": "merchant_not_approved"}`)
    so support can confirm what the customer saw.
  - **403 `reauth_required`** → no recent re-auth. The hub re-auth modal
    pops automatically on a freshly opened tab; close + retry.

### B3. Save the secret key (one-shot reveal)

- **UI**: the Secret Key Reveal dialog (`data-testid="sk-reveal-dialog"`)
  shows the plaintext `sk_live_...` ONCE.
- **Action**: click "Copy to clipboard" (test id `copy-sk-button`) AND
  "Download .txt backup" (test id `download-sk-button`). Then click
  "I've saved it" to dismiss.
- **Critical**: After dismissing, the secret is **never recoverable**.
  Subsequent `GET /v1/embed/keys` returns only `sk_lookup_prefix` (first 12
  chars). To get a fresh sk you must rotate (which gives 24h grace on the
  old one).
- **Smoke test**: captures `secret_key` from the 201 response body, writes it
  to a temp file (mode 0600), asserts subsequent `GET /v1/embed/keys` does
  NOT contain the plaintext sk.

### B4. Set allowed origins

- **UI**: in the Embed Keys card, click the `…` menu on the new key row →
  "Origins" → opens `data-testid="origins-dialog"`.
- **Add**: each origin pattern (e.g. `https://firstchurch.org`,
  `https://www.firstchurch.org`, `staging.firstchurch.org:*`).
- **Backend**: `PUT /v1/embed/keys/{key_id}/origins`,
  body `{"origin_patterns": ["firstchurch.org", "www.firstchurch.org"]}`.
- **Pattern syntax**:
  - Bare host: `firstchurch.org`
  - Wildcard subdomain: `*.firstchurch.org`
  - Wildcard port: `localhost:*`
  - **Rejected**: bare `*`, scheme prefixes (`https://...`), paths.
- **Common failure**: 422 with `invalid_pattern: 'https://firstchurch.org'`
  → strip the scheme. Allowlist matches by hostname only; the SDK sends
  `Origin: https://firstchurch.org` and the backend matches the host.
- **Smoke test**: PUTs the smoke harness's local preview URL host (e.g.
  `localhost:5174`) and asserts the origin is reflected back in the GET.

### B5. Configure the webhook URL + signing secret

- **UI**: scroll to "Webhooks" card (`data-testid="webhooks-card"`) →
  "Edit webhook" → enter URL + select event types.
- **Backend**: `PUT /v1/embed/webhooks` body:
  ```json
  {
    "url": "https://firstchurch.org/api/flock-webhook",
    "events": [
      "donation.created", "donation.completed", "donation.failed",
      "donation.refunded", "recurring.activated", "recurring.cancelled",
      "recurring.payment_succeeded", "recurring.payment_failed",
      "key.frozen"
    ],
    "rotate_secret": true
  }
  ```
- **Expected**: the response includes a one-time `signing_secret`
  (`whsec_...`). Like B3, save it now or regenerate.
- **Smoke test**: configures the webhook URL to point at the smoke
  harness's local HTTP receiver (a port spun up with
  `http.createServer`); captures `signing_secret`.

### B6. Click "Verify Setup"

- **UI**: "Verify Setup" card (`data-testid="verify-flow-card"`) → choose a
  key from the dropdown → click `verify-flow-run-button`.
- **Backend**: `POST /v1/embed/verify-flow` body
  `{"key_pair_id": "...", "amount_cents": 50}`.
- **Expected**: 5 stages, all `passed`, within ~15 seconds:
  1. `key_validation` — key found, scoped to org, not revoked
  2. `session_creation` — merchant has tokenization key + API key
  3. `card_tokenization` — sandbox PAN tokenized via the processor's vault
  4. `nmi_sale_call` — $0.50 sandbox sale completes (`transact.php`)
  5. `auto_refund` — immediate refund of the just-created sale
- **Common failures**:
  - Stage 2 fails `merchant has no processor API key` → boarding incomplete on
    the merchant side; webhooks haven't synced. Wait or re-check A6.
  - Stage 4 fails with the processor gateway error → check that
    `NMI_PARTNER_API_URL` points at `sandbox.nmi.com` for sandbox keys,
    not `secure.nmi.com`. Confirmed in
    `app/services/finance/embed/verify_flow.py`.
  - 429 `verify_flow_rate_limited` → 5 calls per hour per church. Wait for
    the Retry-After window.
- **Smoke test**: posts to `/v1/embed/verify-flow`, asserts
  `response.ok === true` and all 5 stages have `status: "passed"`.

---

## Phase C — Embed installation (web developer)

### C1. Copy the snippet from "Embed Snippet" card

- **UI**: "Embed Snippet" card (`data-testid="embed-snippet-card"`).
  Choose the key from the dropdown → toggle "Reveal publishable key"
  (`data-testid="reveal-pk-toggle"`) → click "Copy snippet"
  (`data-testid="snippet-copy-button"`).
- **The snippet** (canonical form, live mode — sandbox swaps `payments` for `sandbox.payments` and uses a `pk_test_…` key):
  ```html
  <!-- 1st Flock Donations Embed -->
  <script src="https://payments.1stflock.com/v1.js" async defer
          integrity="sha384-..." crossorigin="anonymous"></script>
  <flock-donate publishable-key="pk_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxx"></flock-donate>
  ```
- **Smoke test**: reads the snippet text from the card, asserts it contains
  the freshly minted `publishable_key` and the `<flock-donate>` custom
  element tag.

### C2. Paste into the church's site

- **Where**:
  - The `<script>` tag goes in `<head>` (or the bottom of `<body>` if your
    site is strict about render-blocking).
  - The `<flock-donate>` element goes wherever the donate button should
    appear (e.g. `/give` page).
- **Custom Elements registration**: the SDK auto-registers `flock-donate`
  on script load; no JS init is required.

### C3. (Optional) Customize via attributes

Available attributes (see `donations/node/donations-embed/README.md` for
the full list):

| Attribute            | Type          | Default       | Purpose                                          |
| -------------------- | ------------- | ------------- | ------------------------------------------------ |
| `publishable-key`    | string        | (required)    | The `pk_live_…` or `pk_test_…` minted in B2/B3  |
| `theme`              | `light|dark|auto` | `auto`    | Color scheme                                     |
| `default-amounts`    | comma-sep ints | from API     | Override server-side amount pills                |
| `default-amount`     | int (cents)   | none          | Pre-select a specific amount                     |
| `funds`              | comma-sep UUIDs | from API    | Restrict to a subset of org funds                |
| `default-fund`       | UUID          | none          | Pre-select a specific fund                       |
| `frequency`          | `one_time|weekly|monthly|annual` | none | Pre-select recurrence       |
| `cover-fees-default` | `true|false`  | `false`       | Pre-toggle "I'll cover the fees"                 |
| `theme-primary`      | hex color     | `#0066cc`     | CSS-var override for the primary button         |

Full docs: `https://www.1stflock.com/developers/donations-embed/browser-embed`.

### C4. Deploy to a preview URL whose origin is allowlisted

- **Critical**: the deployed origin must be in B4's allowlist OR the
  embed will refuse to render and show
  `data-testid="embed-origin-blocked"` after the API rejects
  `/v1/embed/config` with 403 `origin_not_allowed`.
- **Smoke test**: serves the static HTML on `localhost:5174` (already in
  the allowlist); the spec asserts the embed mounts (asserts presence of
  `[data-testid="amount-continue"]` after page load).

---

## Phase D — First donation (donor)

### D1. Open the donor URL in incognito

- **Why incognito**: ensures no cached `pk_test_*` from a prior session
  contaminates the test.
- **Expected**: the embed renders with the church name + logo at top, the
  amount-step pills (`$25 / $50 / $100 / $250 / $500` by default) and a
  "Custom amount" input.

### D2. Walk through the 8-step flow

Steps (per `src/steps/step-names.ts`):

1. **Choose your gift amount** — click `$5` pill or type 5.00 in custom →
   click `[data-testid="amount-continue"]`.
2. **Choose how often** — pick "One time" → `[data-testid="frequency-next"]`.
3. **Choose your start date** — only relevant for recurring; skipped for one-time.
4. **Choose where your gift goes** — pick the fund → `[data-testid="fund-next"]`.
5. **Cover processing fees** — leave unchecked → next.
6. **Tell us about you** — first/last name, email, optional phone +
   address → `[data-testid="donor-next"]`.
7. **Choose how to pay** — "Card" tab → enter `4111 1111 1111 1111` exp
   `10/29` cvv `123` → wait for `data-testid="card-token-status"` to show
   "Saved" → `[data-testid="payment-next"]`.
8. **Confirm your gift** — review summary → click
   `[data-testid="confirmation-submit"]`.

### D3. See success state

- **Expected**: `[data-testid="success-inline"]` appears with:
  - `[data-testid="success-amount"]` → `$5.00`
  - `[data-testid="success-fund"]` → fund name
  - `[data-testid="success-method"]` → `Visa ending in 1111`
  - `[data-testid="success-confirmation"]` → confirmation id `cnf_…`
- **Common failures**:
  - "Payment declined" banner → check the test card uses the processor's canonical
    sandbox PAN; AVS-fail PANs (`4000…0002` etc.) decline by design.
  - Spinner that never resolves → the page's origin isn't in the
    allowlist; check the browser network tab for a 403 on
    `POST /v1/embed/sessions`.

### D4. Verify webhook + receipt + dashboard (server-side)

Within ~2 minutes:

| Surface                                             | What to check                                                              |
| --------------------------------------------------- | -------------------------------------------------------------------------- |
| Hub UI: Webhooks → Deliveries                       | New row, event_type `donation.completed`, status `delivered`               |
| Hub UI: Donations dashboard (lives in finance-app)  | New row, $5.00, donor email, fund name, status `completed`                 |
| Donor's email inbox                                 | Receipt with subject "Thank you for your gift to …"                        |
| processor sandbox merchant portal                         | New `sale` transaction in the sandbox merchant's transaction history       |

- **Backend confirmation queries**:
  - `GET /v1/embed/donations?limit=10` (with `sk_live_…` Bearer) — donation
    appears at the head of the list.
  - `GET /v1/embed/webhooks/deliveries?status=delivered` — delivery row.
- **Smoke test (`02-embed-and-donate.spec.ts`)**: drives the embed flow
  end-to-end, then `03-reconcile.spec.ts` asserts the donation appears via
  `GET /v1/embed/donations` with the right amount + fund, AND a
  `donation.completed` webhook envelope hit the local receiver within 60s.

---

## Phase E — Reconciliation (bookkeeper)

### E1. Wait for next processor settlement batch (T+1)

- **When**: processor settles batches once per business day around midnight
  Pacific. Sandbox transactions appear in the next batch but do **not**
  move real money.
- **Where**: processor sandbox merchant portal → Reports → Settlement Batches.
- **Production**: real money lands in the church's banking account ~2
  business days after sale.

### E2. Confirm fund allocation in finance-app

- **URL**: `https://finance.1stflock.com/donations` (the finance-app, NOT
  the hub).
- **Expected**: the $5 donation appears with the fund chosen in D2.
- The mapping is enforced by `DonationAllocation` rows; check by clicking
  the donation → "Allocations" tab.

### E3. Tax statement preview

- **URL**: `https://finance.1stflock.com/donors/<donor-email>` → "Tax
  Statement" tab.
- **Expected**: the $5 donation appears in the donor's annual giving
  total. The receipt email from D4 is also linked.

---

## Failure-mode quick reference

| Symptom                                    | Likely cause                                              | Fix                                                                  |
| ------------------------------------------ | --------------------------------------------------------- | -------------------------------------------------------------------- |
| 409 `merchant_not_approved` on key create  | A6 not done                                               | Wait for `application.merchant_boarded` webhook, refresh A7.        |
| 403 `reauth_required` on key create        | Stale session                                             | Click re-auth modal (auto-pops); retry.                             |
| 422 `invalid_pattern` on origins PUT       | Scheme prefix or bare `*`                                 | Strip `https://`, use `host[:port]` or `*.host` only.               |
| Verify-flow stage 4 NMI gateway error      | `NMI_PARTNER_API_URL` points at prod gateway              | Confirm `sandbox.nmi.com` in env for sandbox keys.                  |
| 429 `verify_flow_rate_limited`             | >5 verify calls/hour per church                           | Wait for `Retry-After` window.                                      |
| Embed renders blank / 403 on `/embed/config` | Origin not allowlisted                                  | Add origin pattern in B4.                                           |
| Webhook never delivered                    | URL not reachable from VPC OR signing secret rotation race | Check Hub → Webhooks → Deliveries row; retry up to 5x with backoff. |
| Donation row missing in finance-app        | processor sandbox didn't capture; check processor portal              | Re-verify card data; sandbox PANs sometimes need fresh batch.       |

---

## Smoke-test crosswalk

The automated smoke suite at `donations/smoke/` proves this runbook still
works on every release. Mapping:

| Phase  | Manual step    | Smoke spec                          | Assertion                              |
| ------ | -------------- | ----------------------------------- | -------------------------------------- |
| A1–A2  | SSO sign-up    | `scripts/seed-test-tenant.sh`       | Tenant + admin row exist               |
| A4–A6  | processor submit     | `scripts/seed-test-tenant.sh`       | `MerchantAccount.is_approved=true`     |
| A7     | Verify status  | `01-onboard-and-key.spec.ts`        | `GET /v1/merchant/account` returns boarding-complete |
| B2     | Mint key       | `01-onboard-and-key.spec.ts`        | `POST /v1/embed/keys` returns `sk_*`   |
| B4     | Origins        | `01-onboard-and-key.spec.ts`        | `PUT /v1/embed/keys/:id/origins` reflects |
| B5     | Webhook config | `01-onboard-and-key.spec.ts`        | Webhook URL points at local receiver    |
| B6     | Verify Setup   | `01-onboard-and-key.spec.ts`        | All 5 stages `passed`                  |
| C2–C4  | Snippet deploy | `fixtures/donor-page.html` + preview server | Embed renders                |
| D2     | Donor flow     | `02-embed-and-donate.spec.ts`       | Steps 1–8 complete, `success-inline` shown |
| D4     | Webhook + DB   | `02-embed-and-donate.spec.ts` + `03-reconcile.spec.ts` | `donation.completed` envelope received within 60s, donation in list |

Run locally:

```bash
cd donations/smoke
cp .env.example .env  # then fill in values
npm install
npx playwright install --with-deps chromium
npm run smoke
```

CI: triggers automatically on every release tag (e.g. `v1.0.0`) and
blocks the publish jobs. Schedule a nightly run via the GitLab UI:
**Settings → CI/CD → Schedules → New** with cron `0 7 * * *` (07:00 UTC =
03:00 ET, well before North-American business hours so failures get a triage
window).

---

## Appendix: hub URL inventory (production)

| URL                                          | Purpose                                  |
| -------------------------------------------- | ---------------------------------------- |
| `https://account.1stflock.com`               | SSO sign-up + login                      |
| `https://hub.1stflock.com`                   | Subscription-management hub              |
| `https://hub.1stflock.com/donations-setup`   | KYB form, embed keys, verify             |
| `https://finance.1stflock.com`               | Bookkeeper-facing finance app            |
| `https://finance.1stflock.com/donations`     | Donations dashboard                      |
| `https://api.1stflock.com/v1/embed/...`      | Embed API (browser pk + SDK sk + hub)    |
| `https://payments.1stflock.com/v1.js`        | Versioned embed bundle, live mode (paired with `pk_live_…`) |
| `https://sandbox.payments.1stflock.com/v1.js` | Versioned embed bundle, sandbox mode (paired with `pk_test_…`) |
| `https://www.1stflock.com/developers/donations-embed/` | Developer portal (19 docs pages) |

For staging, prefix every host with `staging-` (e.g.
`staging-hub.1stflock.com`); the smoke harness refuses to run against any
host that doesn't include `staging` in its name.
