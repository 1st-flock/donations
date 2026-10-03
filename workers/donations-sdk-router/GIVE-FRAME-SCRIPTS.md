# Give frame: script and frame inventory

The give frame (`https://payments.1stflock.com/v1/give`, sandbox:
`https://sandbox.payments.1stflock.com/v1/give`) is the page a live-stream
player's Give panel frames. It takes card details, so it is a payment page.

This file is the written inventory PCI DSS v4.0 requirement 6.4.3 asks for:
every script that can run on the page, why it is there, and how its integrity
is assured. The policy that enforces it, and the same inventory as data, live
in `src/give-frame-policy.ts`. `src/give-frame-policy.test.ts` pins the exact
policy for each host, so a change to what may run on the page fails the tests
until the expected policy is changed in the same commit.

## Scripts

| Script | Where | Why it is needed | Integrity |
|---|---|---|---|
| `/vX.Y.Z/donations-embed.js` (ours) | the page's one `<script>` | The donation form. Built reproducibly in CI (`repro-build`). | SRI `sha384` from the version's manifest (`/sri/vX.Y.Z.json`), plus a per-response CSP nonce. Versions are immutable in R2. |
| `https://staxjs.staxpayments.com/staxjs-captcha.js` | injected by the bundle | The card processor's library: puts the card-number and CVV inputs in the card vendor's own frames and tokenises the card, so card data never touches this page. | None possible: one unversioned, mutable address, no published hashes. Origin pinned by CSP. Observed 2026-10-03: v1.65.0, sha256 `a62384404df28f449c83d987a306f22f25142b6fa52ce134906a5da59095c63c`. |
| `https://www.google.com/recaptcha/api.js` | injected by the processor's library | reCAPTCHA, which the processor's library runs before tokenising (bot and card-testing defence). | None possible (unversioned loader). Path-pinned to `/recaptcha/`. |
| `https://www.gstatic.com/recaptcha/releases/<build>/recaptcha__en.js` | loaded by `api.js` | reCAPTCHA's runtime. | Versioned per release by Google; path-pinned to `/recaptcha/`. |
| `https://cdn.plaid.com/link/v2/stable/link-initialize.js` | injected by the bundle, Bank account tab only | Bank-account linking for ACH gifts. | None possible ("stable" channel, no hashes). Exact path pinned. |

## Frames and connections

| Source | Directive | Why |
|---|---|---|
| `https://api.blockchyp.com` (live) / `https://test.blockchyp.com` (sandbox) | frame-src | The card-number and CVV inputs (`/secure-input`). The processor's library picks the host from the merchant's vendor config. |
| `https://www.google.com/recaptcha/`, `https://recaptcha.google.com/recaptcha/` | frame-src | reCAPTCHA's invisible frame. |
| `https://cdn.plaid.com/` | frame-src | Plaid Link. |
| `https://api.1stflock.com` (live) / `https://api.dev.1stflock.com`, `https://api-demo.1stflock.com` (sandbox) | connect-src | Our API, called with the give session. |
| `https://fattqueryprod.fattlabs.com` | connect-src | The processor's library reads the merchant's public settings and card-vendor key. |
| `https://apiprod.fattlabs.com` | connect-src | The processor's library exchanges the card vendor's token for a payment method. |
| `https://www.google.com/recaptcha/` | connect-src | reCAPTCHA's verification calls. |
| `https://production.plaid.com` (live) / `https://sandbox.plaid.com` (sandbox) | connect-src | Plaid Link. |

Not allowed, though the processor's library can ask for them: NMI Collect.js
(digital wallets, not offered), PayPal (not offered), the library's iframe
reCAPTCHA page (not requested), and the card vendor's own development hosts.

Inline styles: only by this response's nonce (the page's `<style>`, the
embed's stylesheet, and the runtime `<style>` a dropdown's scroll lock writes,
which reads the nonce from `__webpack_nonce__`) or by the hashes in
the version's manifest (`inline_style_hashes`, computed from the bundle at
release by `node/donations-sdk/scripts/inline-style-hashes.mjs`). Style
attributes are allowed: the processor's library and Plaid set them on the
frames they create, and Plaid's guidance requires it.

`frame-ancestors https:`: CSP checks every ancestor, and the embedded player
sits inside churches' own websites, which cannot be listed. A page served over
plain http never hosts the card form.

## Sources

- Processor: https://docs.staxpayments.com/docs/overview-of-staxjs (the library
  address and its use of reCAPTCHA; no CSP is published). The other processor
  hosts were read from the library's source and observed in a headless
  Chromium run of this frame against the processor's sandbox, card typed,
  tokenised and charged, with this policy enforced and no violations.
- reCAPTCHA: https://developers.google.com/recaptcha/docs/faq (CSP section).
- Plaid: https://plaid.com/docs/link/web/ (CSP directives).

## Change detection (11.6.1)

What we do: the policy header is pinned by unit tests; our bundle is pinned by
SRI and immutable per version; the inline-style hashes are recomputed from the
shipped bundle at every release; and the browser enforces the policy on every
load, refusing anything not listed.

Known open item: Plaid's `link-initialize.js` writes one inline `<style>`
of its own. Plaid reads the nonce from its script tag, and `react-plaid-link`
loads that script without one, so the policy blocks that style (observed
2026-10-03; Link still opened and drew over the form). Loading Plaid's script
with the page's nonce removes it.

What we do not do yet: the processor's, Google's and Plaid's scripts cannot be
SRI-pinned and nothing watches their content between releases, and violations
are not reported anywhere (no `report-to` endpoint). Either a scheduled job
that fetches those scripts and the live page's headers and compares them with
this inventory, or a CSP reporting endpoint, would close that gap.
