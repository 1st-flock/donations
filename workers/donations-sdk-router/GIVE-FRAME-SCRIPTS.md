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
| `https://cdn.plaid.com/link/v2/stable/link-initialize.js` | injected by the bundle, Bank account tab only | Bank-account linking for ACH gifts. | None possible ("stable" channel, no hashes). Exact path pinned. Its two script-made `<style>` elements get the page's nonce from the bundle (below). |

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
- reCAPTCHA: https://developers.google.com/recaptcha/docs/faq (CSP section;
  "I'd like to hide the reCAPTCHA badge. What is allowed?").
- Plaid: https://plaid.com/docs/link/web/ (CSP directives).

## Change detection (11.6.1)

What we do: the policy header is pinned by unit tests; our bundle is pinned by
SRI and immutable per version; the inline-style hashes are recomputed from the
shipped bundle at every release; and the browser enforces the policy on every
load, refusing anything not listed.

Plaid's loader writes two `<style>` elements from script (release served
2026-10-03): a probe appended to `<body>` and removed at once
(`#link-stylesheet-test-<n> { width: 100px; height: 100px; }`, to learn
whether the page allows script-made stylesheets), and, when Link opens,
`<style id="plaid-link-stylesheet">` in `<head>`. It gives them the nonce of
`document.currentScript` read when that code is first evaluated, which is when
Link is created, after the loader's own script has finished, so they carry no
nonce even when the loader's `<script>` has one (observed: the policy refused
the probe on every open). The bundle (`nonceForPlaidLink` in
`node/donations-sdk/src/give-frame.ts`) therefore gives exactly those two
elements the page's nonce as Plaid appends them (`appendChild` on `<head>` for
that id, on `<body>` for that exact probe text); nothing else is touched, and
nothing written as HTML can use it. The policy is unchanged. Proven in
Chromium by `smoke/give-frame-local` (Plaid sandbox, Link opened, an account
linked and charged, no violations).

reCAPTCHA's floating badge covered the right end of the Pay button in a
narrow panel. The give frame hides it as Google documents
(`.grecaptcha-badge { visibility: hidden }`, under the `flock-give-frame`
class the frame sets on `<html>`) and shows reCAPTCHA's notice under the form
("This site is protected by reCAPTCHA", which Google requires when the badge
is hidden, in its longer wording with Google's Privacy Policy and Terms of
Service linked, in a new tab).
`<flock-donate>` on a church's own page keeps the badge.

What we do not do yet: the processor's, Google's and Plaid's scripts cannot be
SRI-pinned and nothing watches their content between releases, and violations
are not reported anywhere (no `report-to` endpoint). Either a scheduled job
that fetches those scripts and the live page's headers and compares them with
this inventory, or a CSP reporting endpoint, would close that gap.
