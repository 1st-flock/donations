# CI variables — `gitlab.com/1st-flock/donations`

Operator reference for the CI/CD variables the release pipeline reads.
This doc lives under `docs/operators/` because it is **internal-only** —
it names the third-party providers we use under the hood. The
customer-facing `docs/public/` tree (inside `node/donations-embed/docs/`)
must never name a vendor.

Every variable in this list is set once, in the GitLab project settings:

> **Settings → CI/CD → Variables → Add variable**

All of them must be marked **Masked** and **Protected**. Masked keeps
the secret out of CI logs even if a job accidentally `echo`s it;
Protected restricts the variable to protected branches and protected
tags — which is exactly the surface the release pipeline runs on
(`vX.Y.Z` tags are protected).

| Variable | Required by | Source | Scope |
|---|---|---|---|
| `NPM_TOKEN` | `publish:node:donations-embed`, `publish:node:donations-embed-react`, `publish:node:donations-embed-node` | npmjs.com → automation token | Publish on `@1st-flock` org |
| `PYPI_TOKEN` | `publish:python:donations-embed` | pypi.org → API token | Account-scoped for first publish; can be narrowed to `onefirstflock-donations-embed` after |
| `CLOUDFLARE_API_TOKEN` | `publish:r2:donations-embed` | Cloudflare dashboard → My Profile → API Tokens | R2 object-write on `donations-embed-cdn` (no other scope) |
| `CLOUDFLARE_ACCOUNT_ID` | `publish:r2:donations-embed` | Cloudflare dashboard → Workers & Pages → Account ID (top-right copy button) | n/a (identifier, not a secret per se — but masked to avoid leaking into logs) |

The Go publish path requires no token. `publish:go-tag` uses
`CI_JOB_TOKEN`, which GitLab auto-provisions per job and which is
permitted to push tags within the same project; no operator setup is
needed.

## Detail per variable

### `NPM_TOKEN`

Issued at <https://www.npmjs.com/settings/{username}/tokens>. Choose
**Automation** type (not **Publish** or **Read-only**) — automation
tokens skip 2FA so they work in headless CI. The token's scope must
include the `@1st-flock` organisation with the **Publish** role.

Rotate at least annually. There is no way for the CI pipeline to detect
expiry — the publish job will just fail with a 401 from the registry.

### `PYPI_TOKEN`

Issued at <https://pypi.org/manage/account/token/>. The very first
publish must use an **account-scoped** token because PyPI scoped tokens
require the project to already exist on the index. After v1.0.0 has
landed, rotate to a token scoped to
`onefirstflock-donations-embed` only.

### `CLOUDFLARE_API_TOKEN`

See [`r2-publish-setup.md`](./r2-publish-setup.md) for the click-by-click
of how to mint this token with the right (least-privilege) scope. The
TL;DR is:

- Use the **Custom token** template — NOT one of the pre-canned
  templates that grant overly broad scopes.
- Permissions: **Account → Workers R2 Storage → Edit** only.
- Account resources: include the specific account that owns the bucket.
- Zone resources: leave at "All zones from all accounts" — R2 is not
  zone-scoped. Adding a zone restriction does nothing here.
- Bucket: there is no bucket-level scope in the token UI as of writing.
  Authorisation is enforced at the bucket-policy level (see the IaC
  Terraform module).

### `CLOUDFLARE_ACCOUNT_ID`

Not technically a secret (it shows up in URLs in the dashboard), but we
mark it Masked for the same reason we mark dev URLs masked — to keep
internal infrastructure identifiers from accidentally landing in CI
logs that get shared externally.

## Verifying the variables are set

After adding a new variable, run the next pipeline (e.g. by re-running
the latest MR pipeline) and check that:

1. The masked variable name appears in the job's "Variables" tab.
2. The variable does NOT appear printed in any log line — the masking
   layer should obscure it as `[MASKED]`.

The pipeline does **not** print every variable on startup, so the only
positive confirmation that `CLOUDFLARE_API_TOKEN` is correct is to push
a release tag and watch `publish:r2:donations-embed` succeed.

## Rotating a variable

1. Mint the new token.
2. Update the variable in GitLab CI/CD settings (overwrite, don't
   create a second one).
3. Trigger a no-op CI run (push a docs commit to a protected branch,
   for example) to confirm the new value works.
4. Revoke the old token at the issuing service.

Do step 4 last — if the new variable is wrong, you want the old token
still alive so a quick rollback is possible.
