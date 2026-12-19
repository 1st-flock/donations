# CI and releases — `github.com/1st-flock/donations`

This is the **public** repository for the 1st Flock donations SDKs, four
customer-facing packages in one repo:

```
github.com/1st-flock/donations
├── node/
│   ├── donations-sdk/         @1st-flock/donations-embed       (browser web component + CDN bundle)
│   ├── donations-sdk-react/   @1st-flock/donations-embed-react (React wrapper)
│   └── donations-sdk-node/    @1st-flock/donations-embed-node  (server SDK)
├── python/
│   └── donations-embed/       onefirstflock-donations-embed    (Python SDK, PyPI)
└── cross-sdk-fixtures/        canonical webhook contract fixtures
```

The router that serves the CDN bundles and the give frame lives in
`1st-flock/donations-router`, with its own CI and deploy.

CI is one GitHub Actions workflow, [`.github/workflows/ci.yml`](.github/workflows/ci.yml).
Its header lists every job; this page covers what an operator needs.

## One tag, one run, every package

**One tag** (`vX.Y.Z`) → **one workflow run** → **every package publishes**,
all at the same version. The tag IS the version: each job writes it into
every manifest with `scripts/bump-version-from-tag.sh` before building, and
the `tag-version-match` gate in `ci/security-gates.sh` checks it.

| Stage | Jobs | When |
|---|---|---|
| test | `test:node`, `test:python`, `smoke:e2e:structural`, `smoke:e2e:full`, `release-gate:smoke`, `test:r2-publish:dry-run` | pull requests and `main` pushes (scoped to the trees that changed); every release tag |
| security | per-package gates (`ci/security-gates.sh`) | release tag only |
| publish | npm ×3, the CDN bundle to R2, PyPI | release tag only, and only while the org variable `CI_PLATFORM` is `github` |

Release tags match `^v\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$`; a pre-release
suffix (`v1.7.0-rc.1`) is allowed and useful for testing.

## Publishing: trusted publishing, no tokens

npm and PyPI need no token: they publish by trusted publishing (OIDC).
npmjs.com (`@1st-flock/donations-embed`, `-embed-node`, `-embed-react`) and
pypi.org (`onefirstflock-donations-embed`) each trust repository
`1st-flock/donations`, workflow `ci.yml`, no environment. npm attaches
provenance. A new package needs that trusted publisher on its registry
before its first release.

The CDN bundle goes to R2 through `ci/r2-publish.sh`: the versioned bundle,
its source map, SRI and SBOM under `v<version>/`, then the major alias
`latest/v<major>.txt` last.

## Secrets and variables

| Name | Kind | Used by |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | org secret (Terraform-managed, infrastructure `cloudflare_account_token.github_ci`) | `publish:r2:donations-sdk` |
| `CLOUDFLARE_ACCOUNT_ID` | variable | `publish:r2:donations-sdk` |
| `CI_READER_APP_CLIENT_ID` / `CI_READER_PRIVATE_KEY` | variable / secret (the read-only CI reader GitHub App) | `smoke:e2e:full`, to clone `main-api` |
| none for the sandbox keys | read at run time from AWS Secrets Manager with the job's OIDC role `flock-gha-donations-smoke` (payment-processor and Plaid dev credentials) | `smoke:e2e:full` |
| `CI_PLATFORM` | org variable | gates every publish job |

GitHub withholds secrets from forks, so a fork's pull request runs the tests
but not `smoke:e2e:full`.

## Customer install paths

| SDK | Install command |
|---|---|
| `@1st-flock/donations-embed` | `npm install @1st-flock/donations-embed` |
| `@1st-flock/donations-embed-react` | `npm install @1st-flock/donations-embed-react` |
| `@1st-flock/donations-embed-node` | `npm install @1st-flock/donations-embed-node` |
| `onefirstflock-donations-embed` | `pip install onefirstflock-donations-embed` |

## Verification commands (local)

```bash
# All Node packages (pnpm workspace)
pnpm install
pnpm -r typecheck
pnpm -r lint
pnpm -r build
pnpm -r test

# Python
cd python/donations-embed
uv venv && source .venv/bin/activate
uv pip install -e ".[dev]"
ruff check src tests
pytest -v
deactivate
```

The security gates run locally per package:

```bash
bash ci/security-gates.sh node/donations-sdk
bash ci/security-gates.sh node/donations-sdk-react
bash ci/security-gates.sh node/donations-sdk-node
bash ci/security-gates.sh python/donations-embed
```

The `tag-version-match` gate no-ops locally (no tag).

## Cutting a release

1. Open a pull request into `develop`; merge it once CI is green.
2. Promote `develop` to `main` and let the `main` run go green.
3. Tag the release on `main` and push the tag:

   ```bash
   git tag -s v1.6.4 -m v1.6.4 origin/main
   git push origin v1.6.4
   ```

4. Watch the tag's run to green: every test job, every security gate, then
   the publish jobs.
5. Check the published versions:

   ```bash
   npm view @1st-flock/donations-embed version
   npm view @1st-flock/donations-embed-react version
   npm view @1st-flock/donations-embed-node version
   pip index versions onefirstflock-donations-embed
   ```

## Reporting issues

File issues at <https://github.com/1st-flock/donations/issues>. The repo is
public; send security-sensitive reports to <security@1stflock.com> instead.
