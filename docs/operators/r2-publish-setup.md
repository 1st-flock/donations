# R2 publish setup — donations-embed bundle (Plan 9A)

Operator runbook for the CI variables that drive
`publish:r2:donations-embed` in `.gitlab-ci.yml`. This is the job that
uploads the donations-embed IIFE bundle, sourcemap, SRI manifest, and
SBOM to the public CDN object store on every `vX.Y.Z` tag push.

This doc lives under `docs/operators/` because it is **internal-only**
and names the underlying edge / storage provider. Customer-facing docs
under `node/donations-embed/docs/public/` must never name a vendor —
present the CDN as 1st Flock infrastructure.

## What this job does

On every release tag (`vX.Y.Z`), after the security gate has signed off
the bundle bytes (gitleaks + license + path-leak + vendor-leak +
vuln-scan + repro-build + sri + sbom + tarball-audit + tag-version-match),
the job uploads four objects to the `donations-embed-cdn` R2 bucket:

```
donations-embed/v<X.Y.Z>/donations-embed.js
donations-embed/v<X.Y.Z>/donations-embed.js.map
donations-embed/sri/v<X.Y.Z>.json
donations-embed/sbom/v<X.Y.Z>.json
```

The `latest/v<MAJOR>.txt` alias is **NOT** touched. Alias promotion is
the only thing that affects existing customers, and we keep that
operator-gated behind the canary / rollout window per the Worker
runbook (see `infrastructure/src/workers/donations-embed-cdn-router/README.md`,
"Promoting a version to the major-line alias").

Re-running the job on the same tag is idempotent — every key is
content-addressed by version, and `repro-build` has already verified
the bundle is byte-stable.

## One-time operator setup

### 1. Mint the API token (Cloudflare dashboard)

> Go to **My Profile → API Tokens → Create Token**.

Use the **Custom token** template. The pre-canned templates grant scopes
we don't need (Workers deploy, Zone DNS, etc.) — least privilege is the
goal here.

| Field | Value |
|---|---|
| **Token name** | `donations-embed-cdn — R2 write (CI)` |
| **Permissions** | `Account` → `Workers R2 Storage` → `Edit` |
| **Account Resources** | `Include` → `<the specific account that owns the bucket>` |
| **Zone Resources** | Leave at default (R2 is not zone-scoped) |
| **Client IP Address Filtering** | (optional) lock down to GitLab.com runner IPs if your security review requires it; usually skipped |
| **TTL** | 1 year (forces rotation; calendar a reminder) |

Click **Continue to summary**, then **Create Token**. **Copy the token
NOW** — Cloudflare won't show it again. If you forget, you have to
delete the token and mint a new one.

### 2. Look up the Account ID

> Cloudflare dashboard → **Workers & Pages** → top-right of the page,
> below your name.

Click the **Copy** icon next to the alphanumeric Account ID. This is
not a secret per se (it appears in dashboard URLs), but we still treat
it as masked CI input to keep it out of logs.

### 3. Add both variables to the GitLab project

> **Settings → CI/CD → Variables → Add variable**.

Add both:

| Key | Value | Type | Mask? | Protect? |
|---|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | (the token from step 1) | Variable | **Yes** | **Yes** |
| `CLOUDFLARE_ACCOUNT_ID` | (the account ID from step 2) | Variable | **Yes** | **Yes** |

Marking them Protected restricts them to protected branches / tags. The
release pipeline runs on protected `vX.Y.Z` tags, so this is the
correct scope.

See [`CI-VARIABLES.md`](./CI-VARIABLES.md) for the full list of CI
variables the project uses.

### 4. Verify

Push a tag of the form `vX.Y.Z-rc.0` (a pre-release suffix is allowed
by the release-tag regex). Watch `publish:r2:donations-embed` in the
pipeline — it should:

1. Print `[publish:r2] release tag: vX.Y.Z-rc.0`.
2. Print the four staged object hashes.
3. Authenticate via `wrangler whoami` (success = token works).
4. Upload the four objects, printing each one's R2 key + ETag.
5. End with the `PUBLISHED 4 objects` summary line.

If any of these fail, see Troubleshooting below.

## Per-release operator checks

After the pipeline goes green, smoke-test the CDN host before promoting
the alias:

```sh
VERSION=1.2.3   # the tag you just pushed, minus the leading 'v'

# 1. Bundle is reachable.
curl -fsSI "https://embed.1stflock.com/v${VERSION}/donations-embed.js"
#   ⇒ HTTP/2 200, Content-Type: application/javascript; charset=utf-8

# 2. SRI manifest is reachable + parseable JSON.
curl -fsS "https://embed.1stflock.com/sri/v${VERSION}.json" | jq .integrity
#   ⇒ "sha384-XXXXXXXX…"

# 3. SBOM is reachable.
curl -fsSI "https://embed.1stflock.com/sbom/v${VERSION}.json"
#   ⇒ HTTP/2 200, Content-Type: application/json; charset=utf-8

# 4. The integrity in the manifest matches the bundle bytes.
EXPECTED="$(curl -fsS "https://embed.1stflock.com/sri/v${VERSION}.json" | jq -r .integrity)"
ACTUAL="sha384-$(curl -fsS "https://embed.1stflock.com/v${VERSION}/donations-embed.js" \
  | openssl dgst -sha384 -binary | openssl base64 -A)"
[[ "${EXPECTED}" == "${ACTUAL}" ]] && echo "OK: SRI matches bundle"
```

Once all four checks pass, you can decide whether to promote the
major-line alias. That is **manual** and lives in the Worker runbook,
not here.

## Troubleshooting

### `[publish:r2] CLOUDFLARE_API_TOKEN is unset`

The masked variable wasn't picked up. Common causes:

1. The variable was added as **un-Protected** but the pipeline is
   running on a **Protected** tag. GitLab does not expose un-Protected
   variables to protected refs. Edit the variable, tick **Protected**,
   re-run the job.
2. The variable was added at the **group** level instead of project
   level, and a project-level override is shadowing it. Check the
   "Variables" tab on the running job — if the value column shows
   `[MASKED]`, the variable IS bound; if the row is missing entirely,
   it isn't reaching the job.

### `[publish:r2] CLOUDFLARE_API_TOKEN failed authentication`

`wrangler whoami` rejected the token. Common causes:

1. Token is expired (TTL hit). Mint a new one and update the variable.
2. Token has the wrong permission set. Re-check that you picked
   `Account → Workers R2 Storage → Edit` (not Read, and not the
   Workers Scripts permission which is similarly named).
3. The token's account-resource scope doesn't include the account
   `CLOUDFLARE_ACCOUNT_ID` points at. Re-mint with the correct account
   selected, or correct the account ID variable.

### `wrangler r2 object put` fails with `bucket not found`

The `donations-embed-cdn` bucket doesn't exist (or the token isn't
allowed to see it). The bucket is managed by Terraform in the
`infrastructure/` repo — confirm `terraform apply` has been run there
and that the bucket appears in the Cloudflare R2 dashboard.

### Objects upload but the CDN host returns 404

Two layers exist:

1. The R2 bucket (where this job writes).
2. The Worker that fronts the bucket and serves
   `embed.1stflock.com`.

A 404 from `embed.1stflock.com/v<X.Y.Z>/donations-embed.js` means
either:

- The Worker isn't deployed at the right route → infrastructure
  problem, see the Worker README.
- The R2 key doesn't match the Worker's expected layout → unlikely,
  but verify by listing the bucket directly:

  ```sh
  wrangler r2 object list donations-embed-cdn
  ```

  The keys must look exactly like `donations-embed/vX.Y.Z/donations-embed.js`.
  If they look different, the upload paths in `.gitlab-ci.yml`
  drifted from the Worker contract.

## Rollback

Per-version objects are immutable + content-addressed; there's no
"unpublish a version" path. Customers who pinned to that version keep
loading it forever. The only mutable surface is the
`donations-embed/latest/v<MAJOR>.txt` alias, and rolling back is
documented in the Worker runbook (write the previous version string
back to that key).

## References

- Worker contract + per-key URL shape:
  `infrastructure/src/workers/donations-embed-cdn-router/README.md`
- CI variables index: [`CI-VARIABLES.md`](./CI-VARIABLES.md)
- Cutting a release end-to-end: `CI.md` at the repo root
- The future `latest/v<MAJOR>.txt` alias-promote automation: tracked as
  Plan 9C (out of scope for this job)
