---
title: Compliance & Security
description: PCI SAQ A scope, annual self-assessment guidance, CSP and SRI recipes, data residency, and customer obligations summary.
slug: /donations-embed/compliance
nav_order: 9
category: donations-embed
app: donations-embed
access_level: public
related_pages:
  - /donations-embed/getting-started
  - /donations-embed/browser-embed
  - /donations-embed/webhooks
---

# Compliance & Security

The Donations Embed is designed so that integrating it puts you in **PCI DSS SAQ A** scope — the simplest of the PCI self-assessment questionnaires. Donor card data is tokenised inside an isolated iframe loaded from our domain before it ever touches your code, your servers, or any system you operate. This page documents the scope, the annual self-assessment cadence, the Content Security Policy and Subresource Integrity recipes, where data lives, and what you are responsible for.

## PCI scope

### What SAQ A is

The Payment Card Industry Data Security Standard (PCI DSS) defines several Self-Assessment Questionnaires (SAQs) for merchants who do not store, process, or transmit card data themselves. **SAQ A** is the questionnaire for merchants who:

- Accept card-not-present transactions only (no in-person card swipes).
- Have **fully outsourced** all payment processing to a PCI DSS validated third-party service provider.
- Do not store, process, or transmit account data on their systems.
- Do not host any HTML or JavaScript that captures account data — the payment form is served entirely from the third-party service provider's domain (in our case, the embed's tokenisation iframe is served from `embed.1stflock.com`).

SAQ A merchants answer roughly 22 questions per quarter (versus hundreds for SAQ D) and have no on-site assessment requirement. It is by a wide margin the cheapest and fastest way to be PCI compliant.

### Why your integration qualifies for SAQ A

When a donor enters their card, the card form rendered inside `<flock-donate>` is **not part of your page**. It is rendered inside an iframe loaded from `embed.1stflock.com` — a domain we operate, certified annually under PCI DSS as a Service Provider Level 1.

The card data is tokenised inside that iframe before any field value crosses the iframe boundary. Your page never sees the card number, expiry, or CVV. Your server never sees them. Even our own backend never sees the raw card number — the tokenisation iframe sends them directly to the certified vault, which returns a single-use token that is what eventually flows through our API.

This pattern is exactly the architecture that the PCI SSC describes as the SAQ A model in their guidance. You are eligible for SAQ A from the moment you paste in the embed snippet.

### Annual self-assessment

PCI compliance is an **annual** cycle for SAQ A merchants. Once a year (sometime within 12 months of your last attestation), you must:

1. Re-confirm that you still meet the SAQ A eligibility criteria.
2. Answer the 22 SAQ A questions.
3. Sign the Attestation of Compliance (AoC) and either keep it on file or send it to your acquiring bank if asked.

To make this trivial, the Hub portal provides a pre-filled SAQ A PDF generator under **Donations Embed → Compliance**. It pulls your organisation profile and renders a PDF with most fields pre-filled, including:

- The certified Service Provider's name (the company providing the underlying processing infrastructure).
- The list of services in scope.
- The DSS version and the AoC date.

You only need to fill in your contact information, sign, and date the document. Download the latest PDF from the **Compliance** tab any time.

> **Important:** The pre-filled PDF is a starting point, not legal advice. If your environment includes additional payment paths (e.g. a separate in-person donation counter, or a different giving platform alongside the embed), those may move you out of SAQ A scope and into a different SAQ. When in doubt, consult your acquiring bank or a Qualified Security Assessor (QSA).

## CSP and SRI recipe

If your site sets a Content Security Policy (which it should), the embed's script and the tokenisation iframe must be allowlisted. Add the directives below to your CSP. If you do not yet have a CSP, this is a good time to start — adding one is straightforward and substantially raises the bar for cross-site scripting attacks.

### Required CSP directives

Add the following sources to the matching directives. Merge with whatever you already have; do not replace.

| Directive | Required source | Purpose |
| --- | --- | --- |
| `script-src` | `https://embed.1stflock.com` | Loads the `<flock-donate>` web component bundle. |
| `connect-src` | `https://api.1stflock.com` | API calls from the embed (`/v1/embed/config`, `/v1/embed/sessions`, etc.). |
| `connect-src` | `https://api.sandbox.1stflock.com` | API calls in sandbox mode. |
| `frame-src` | `https://embed.1stflock.com` | The tokenisation iframe. |
| `style-src` | `'unsafe-inline'` (or a per-request nonce) | The embed injects a single inline `<style>` per render to apply theme tokens. |
| `img-src` | `https://embed.1stflock.com` | Brand logos and trust-mark images. |
| `font-src` | `https://embed.1stflock.com` | Embedded UI font (when the active theme uses a custom font). |

A production-ready CSP that supports the embed:

```http
Content-Security-Policy:
  default-src 'self';
  script-src 'self' https://embed.1stflock.com;
  style-src 'self' 'unsafe-inline';
  connect-src 'self' https://api.1stflock.com https://api.sandbox.1stflock.com;
  frame-src 'self' https://embed.1stflock.com;
  img-src 'self' data: https://embed.1stflock.com;
  font-src 'self' https://embed.1stflock.com;
  object-src 'none';
  base-uri 'self';
  form-action 'self';
```

If your site already uses a CSP nonce strategy, you can replace `'unsafe-inline'` for `style-src` with a per-request nonce — generate the nonce, attach it to your `<style>` tags, and include `'nonce-<value>'` in the CSP.

For a sandbox-only environment, you may omit the `https://api.1stflock.com` source. For a live-only environment, you may omit `https://api.sandbox.1stflock.com`. Both are listed above so a single header works in either environment.

### Subresource Integrity (SRI)

When you load the embed via `<script>` tag (rather than a bundler import), you can pin the bundle's hash so a tampered file is rejected by the browser. The current v1 SRI hash is published at `https://embed.1stflock.com/v1/INTEGRITY.txt` and is updated whenever the bundle changes (which is rare — minor v1 patches re-use the same hash unless the bytes change).

```html
<script
  type="module"
  src="https://embed.1stflock.com/v1/flock-donate.js"
  integrity="sha384-<HASH_FROM_INTEGRITY_TXT>"
  crossorigin="anonymous"
></script>
```

The hash file is updated atomically — at any given moment, the hash you fetch matches the bundle that is being served. If you want to lock to a specific version forever, request a permanent versioned URL from your account manager (e.g. `https://embed.1stflock.com/v1.0.0/flock-donate.js`).

> **Note:** SRI is optional. The bundle is served from a domain we control with TLS and HSTS; tampering at the network layer is already infeasible. SRI adds a defence-in-depth layer for high-security environments.

## Data residency

### Where data lives

| Data | Where it is stored | Encryption |
| --- | --- | --- |
| Donor PII (name, email, address) | 1st Flock managed databases in the United States. | TLS 1.2+ in transit, AES-256 at rest. |
| Card details (PAN, expiry, CVV) | A PCI DSS Level 1 certified third-party vault. **Never** stored by 1st Flock. | TLS 1.2+ in transit, vendor-side AES-256 at rest. |
| ACH bank details (routing, account) | A PCI DSS Level 1 certified third-party vault. **Never** stored by 1st Flock. | TLS 1.2+ in transit, vendor-side AES-256 at rest. |
| Donation records (amount, fund, status, timestamps) | 1st Flock managed databases in the United States. | TLS 1.2+ in transit, AES-256 at rest. |
| Receipt PDFs and donor statements | 1st Flock managed object storage in the United States. | TLS 1.2+ in transit, AES-256 at rest. |
| Webhook signing secrets | 1st Flock managed secrets store. | Encrypted at rest with KMS-managed keys; not retrievable in plaintext after creation. |

If you have customers outside the United States and need data-residency commitments in a different region, contact your account manager — we offer EU-resident environments for organisations subject to GDPR-style data localisation.

### What is encrypted

- All data in transit is TLS 1.2 or newer. We do not accept TLS 1.0/1.1.
- All data at rest is AES-256.
- API keys (publishable and secret) are stored as Argon2id-hashed digests; we cannot recover the plaintext of a secret key after creation. Lost secret keys must be rotated.
- Webhook signing secrets follow the same pattern — stored as a hash, not retrievable after creation.

### Backups and retention

- Donations are retained for the lifetime of your subscription plus 7 years (the standard nonprofit accounting retention window in the United States).
- Webhook delivery records (the response body and headers your endpoint returned) are retained for 30 days.
- Audit logs (every API call by an authenticated principal) are retained for 1 year.
- Donor PII can be deleted on request — see the **Customer obligations** section below for the GDPR / CCPA workflow.

## GDPR, CCPA, and donor privacy rights

The Donations Embed processes donor personal data on your behalf. When a donor asserts a privacy right under the EU General Data Protection Regulation (GDPR), the California Consumer Privacy Act (CCPA), or any other equivalent regime, both you and 1st Flock have obligations. This section spells out who is responsible for what and how to action each request type.

### Roles

| Role | Who it is | What they do |
| --- | --- | --- |
| **Data Controller** | You (the organisation accepting donations). | Decides what data is collected, what it is used for, and how long it is retained beyond the legal minimum. Owns the relationship with the donor. Receives and triages privacy requests. |
| **Data Processor** | 1st Flock. | Processes donor data on your documented instructions only. Does not use donor data for our own purposes. Provides the tooling for you to action privacy requests. Signs a Data Processing Addendum (DPA) with you. |

The boundary is the same under CCPA, where 1st Flock is your **Service Provider** and you are the **Business**. We do not sell or share donor data, and our DPA contains the contractual restrictions CCPA requires of a Service Provider.

### What donor data we process

| Category | Field examples | Purpose | Retention |
| --- | --- | --- | --- |
| Identifiers | Name, email, billing address. | Render receipts, deliver donor statements, populate audit logs. | Lifetime of subscription + 7 years (US tax-receipt minimum). |
| Financial transaction data | Donation amount, fund, frequency, payment method type and last 4. | Process the transaction, generate receipts and statements, reconcile against bank deposits. | Same as above. |
| Card and bank account details | PAN, expiry, CVV, routing, account number. | Authorise the transaction at the certified vault. | **Never stored by 1st Flock.** Held only in the vault, scoped to the single transaction. |
| Technical metadata | IP address, user-agent, donation flow telemetry. | Fraud prevention, abuse detection (card-testing protection), aggregate analytics. | 90 days (raw); aggregated indefinitely. |
| Communication preferences | Opt-in for receipt delivery only. | Send the donation receipt the donor explicitly requested. | Lifetime of the donor record. |

We do not use donor data for marketing, profiling, or any purpose unrelated to processing the donation you authorised. We do not sell or share donor data with any third party for that party's own use.

### Where donor data is stored

| Region | What lives there | Default? |
| --- | --- | --- |
| United States | All donor PII, donation records, receipts, audit logs, and webhook delivery records for accounts provisioned without a residency override. | Yes. |
| European Economic Area | All donor PII, donation records, receipts, audit logs, and webhook delivery records for accounts provisioned with the EU residency override. | Available on request — contact your account manager. |

For accounts with the EU residency override, donor data never leaves the EEA. Processing nodes, backups, and disaster-recovery copies are all in-region. The only exception is the certified card / ACH vault, which routes to its own regional endpoint based on the cardholder's country.

We do not transfer donor PII outside its provisioned region without your prior written instruction. International data transfers from the EEA to the US (for US-resident accounts) are governed by Standard Contractual Clauses (SCCs) included in the DPA.

### Encryption at rest and in transit

- All donor PII is encrypted at rest with AES-256 using keys held in our managed key store.
- All transport uses TLS 1.2 or newer. We do not accept TLS 1.0/1.1.
- Backups are encrypted with the same scheme, with separate key material so a compromised primary cannot decrypt backups.
- Card and ACH details, where they exist at all, live in the certified vault under that vault's separately-attested encryption regime — see the **Subprocessor list** in the Hub for the vault's certifications.

### Donor rights and how to action them

Both GDPR and CCPA give donors a similar set of rights. Action each one through the Hub's **Donations Embed → Donor Privacy** tab — every action is recorded in your audit log and (where applicable) emits a webhook so your downstream systems stay in sync.

| Right (GDPR Article / CCPA Section) | What the donor is asking for | How to action it |
| --- | --- | --- |
| Access (GDPR Art. 15 / CCPA §1798.110) | "Send me a copy of every record you hold about me." | Hub **Donor Privacy → Export** generates a JSON bundle of every donation, allocation, communication, and audit-log entry tied to the donor's email. Deliver the bundle to the donor through whatever channel you confirmed their identity on. |
| Rectification (GDPR Art. 16) | "Correct my name / address / email — it's wrong." | Hub **Donations → Donor → Edit** updates the canonical record. Receipts already issued retain their historic snapshot for tax-record integrity; future communications use the corrected value. |
| Erasure / Deletion (GDPR Art. 17 / CCPA §1798.105) | "Delete every record you hold about me." | Hub **Donor Privacy → Delete**. See the "Deletion process" subsection below for what we do, what we keep, and why. |
| Restriction of processing (GDPR Art. 18) | "Stop processing my data while I dispute its accuracy." | Hub **Donor Privacy → Suspend**. Receipts and recurring schedules pause; the record is read-only until you lift the restriction. |
| Data portability (GDPR Art. 20 / CCPA §1798.130) | "Send my data to me (or to another provider) in a machine-readable format." | The same JSON bundle from the Access action satisfies portability. The format is documented in **Donor Privacy → Schema reference**. |
| Objection (GDPR Art. 21) | "Stop using my data for X purpose." | Hub **Donor Privacy → Update preferences**. Most processing is contractual (you must process to deliver the receipt the donor asked for) so objection-only requests are rare; the remaining surfaces (fraud signal aggregation, anonymous analytics) can be opted out individually. |
| Right to non-discrimination (CCPA §1798.125) | "Don't penalise me for exercising my privacy rights." | This is a contractual obligation on you, not a Hub feature. Honour it in your donor relationship. |
| Authorised agent requests (CCPA) | "I'm acting on behalf of a donor." | Verify the agent's authority through your standard process before invoking any of the above actions. The Hub records the authorising party in the audit log. |

You must respond to a verifiable consumer request within **45 days** under CCPA, or **30 days** under GDPR (extendable by 60 days for complex requests). The Hub timestamps each privacy-action so you can prove the response was timely.

### Deletion process

When you action a deletion request via the Hub, the platform:

1. **Anonymises the donor record.** Name, email, postal address, phone, and any free-text donor message are replaced with a deterministic hash. Aggregate totals (annual giving, fund splits) remain accurate but no individual record can be re-identified from the anonymised row.
2. **Cancels active recurring schedules.** Any in-flight recurring donation is cancelled at the gateway and a `recurring.cancelled` webhook is emitted.
3. **Removes the donor from communication targeting.** Future receipts (for any pending in-flight transaction) are addressed to the anonymised hash; no further outreach can be sent.
4. **Records the request in your audit log.** With timestamp, requesting party, and the original donor's hashed identifier so you can prove the request was actioned.
5. **Emits a `donor.deleted` webhook** to your configured endpoint so your CRM, ledger, and downstream systems can apply the same anonymisation.

**What is retained.** Donations subject to legally-required retention (the 7-year US nonprofit accounting window for issued tax receipts is the most common case) are anonymised in place: the underlying transaction record persists in tax-compliant form but cannot be linked back to the donor. The audit trail of the deletion request is itself retained for 7 years so your compliance file is provable.

**What about backups.** Deletion propagates to backups within 30 days as old backup snapshots roll off. Restoration of a backup made before a deletion request is gated behind a privacy-team review that re-applies any pending deletions before the restore completes.

### Service Provider Attestation, DPA, and subprocessors

For your privacy file, the Hub provides downloadable artifacts under **Account → Privacy**:

- **Data Processing Addendum (DPA)** — pre-signed by 1st Flock; counter-sign and retain. Covers GDPR Art. 28 (processor obligations) and the CCPA Service Provider terms.
- **Standard Contractual Clauses (SCCs)** — included in the DPA Annex; in force for any cross-border transfer to a US-resident account.
- **Subprocessor list** — every entity that may handle donor data on our behalf, with their purpose, data-residency, and certifications. Updated whenever we add or remove a subprocessor; you receive at least 30 days' notice before a new subprocessor is added.
- **SOC 2 Type II report** — annual, shared under NDA via your account manager. Covers the controls we operate against the SOC 2 Trust Services Criteria.
- **PCI Service Provider Attestation of Compliance (AoC)** — annual, scope covers the donations-embed surface.

### Submitting a privacy escalation to 1st Flock

If a donor complains directly to us instead of to you (which is rare but does happen), we forward the complaint to the data-controller contact on your account profile within 48 hours and do not action the request unilaterally. To make sure that hand-off goes to the right person, keep your **Account → Profile → Privacy contact** field current.

## Customer obligations

The following are your responsibilities, not ours. None are difficult; we list them so there is no ambiguity.

### 1. Protect your secret keys

Secret keys (`sk_…`) are bearer tokens. Anyone who possesses one can act as your organisation against the API. Store them in a secrets manager (your platform's environment-variable store, AWS Secrets Manager, GCP Secret Manager, HashiCorp Vault, etc.). Never:

- Commit them to source control.
- Embed them in client-side code.
- Log them in plaintext.
- Share them via email or chat.
- Reuse a live key in sandbox.

If you suspect a key is compromised, rotate it immediately from the Hub portal. The previous pair stays valid for 24 hours after rotation as a grace window so you can deploy the new key without downtime.

### 2. Protect your webhook signing secret

The signing secret is what gives your endpoint confidence that an inbound delivery is genuinely from us. Treat it like a secret key — store in a secrets manager, never log in plaintext. To rotate, change the endpoint URL in the Hub; we generate a new secret and return it once.

### 3. Use SAQ A self-assessment annually

You are responsible for completing your SAQ A and Attestation of Compliance once every 12 months, regardless of whether your acquiring bank asks for it. The Hub provides the pre-filled PDF; you sign and date it.

### 4. Set up a Content Security Policy

Per the recipe above. A CSP is not strictly required for the embed to work, but your security posture (and your SAQ A answers) are stronger with one in place.

### 5. Honour donor data deletion requests

If a donor invokes their GDPR (Right to Erasure) or CCPA (Right to Delete) rights, action the request via the Hub's **Donor Privacy → Delete** tab. The full mechanics — what the platform does on your behalf, what it retains for tax-record integrity, and how the deletion propagates through backups — are documented in [GDPR, CCPA, and donor privacy rights → Deletion process](#deletion-process) above.

The same section lists every other privacy right the donor may invoke (access, rectification, restriction, portability, objection) and which Hub action satisfies each one.

### 6. Validate webhook signatures on every delivery

Every webhook delivery is signed. Validating the signature is not optional — without it, an attacker who learns your webhook URL can submit forged events. The SDKs do this for you in one line; if you are not using an SDK, see the [Webhooks → Signature verification](./webhooks#signature-verification) reference implementation.

### 7. Dedupe webhook deliveries by event ID

Delivery is at-least-once. Persist `event.id` and short-circuit re-deliveries. See [Webhooks → Idempotency on your side](./webhooks#idempotency-on-your-side) for the recipe in each SDK.

### 8. Use the appropriate environment

Use sandbox keys (`pk_test_…` / `sk_test_…`) in development, staging, CI, demo environments, and any other non-production system. Use live keys (`pk_live_…` / `sk_live_…`) only in production. Mixing them is rejected at the API edge, but the rejection is a 401 — you want to catch this before you ship, not at runtime in production.

### 9. Monitor webhook delivery health

The Hub portal's **Donations Embed → Webhooks → Deliveries** tab surfaces delivery success rate and latency. We alert internally if your endpoint's failure rate spikes, but the responsibility for ensuring your endpoint is up and responding within 10 seconds is yours.

### 10. Keep your contact information current

Notifications about platform changes, planned maintenance, deprecation timelines, and security advisories are delivered to the email addresses on your organisation profile. Keep them current under **Account → Profile**.

## A note on vendor independence

This documentation is intentionally vendor-neutral. The underlying tokenisation vault, payment gateway, and infrastructure providers are implementation details that may change over time without notice to you. The vendor-neutral identifiers in our API responses (`processor_transaction_id`, `processor_refund_id`, `processor_subscription_id`) are stable across vendor changes. The webhook event payloads and HTTP error envelopes are stable across vendor changes. The SDKs are stable across vendor changes.

In other words: nothing in your integration code should ever need to know who the underlying vendor is. If you find yourself wanting to look it up, please [open a ticket](https://1stflock.com/support) — we want to know about whatever leak made you feel that need so we can plug it.

## Compliance summary downloads

The Hub provides downloadable artifacts for your compliance file:

- **SAQ A pre-filled PDF** — under **Donations Embed → Compliance → SAQ A PDF**.
- **Service Provider Attestation of Compliance (AoC)** — under **Donations Embed → Compliance → Provider AoC**. Updated annually.
- **Subprocessor list** — under **Account → Privacy → Subprocessors**. Lists every subprocessor that may handle your data, with their purpose and data-residency commitments.
- **Data Processing Addendum (DPA)** — under **Account → Privacy → DPA**. Pre-signed; counter-sign and return for your records.

## Next steps

- [Webhooks → Signature verification](./webhooks#signature-verification) — implementation details for verifying signed deliveries.
- [Operations](./operations) — versioning, deprecation, rate limits.
- [Browser Embed](./browser-embed) — the embed's attribute reference.
