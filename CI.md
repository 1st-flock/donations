# CI matrix — `gitlab.com/1st-flock/donations`

This is the **PUBLIC, PRIMARY** repository for the 1st Flock donations
SDK family — five customer-facing packages in one repo:

```
gitlab.com/1st-flock/donations.git
├── node/
│   ├── donations-embed/         (browser web component)
│   ├── donations-embed-react/   (React wrapper)
│   └── donations-embed-node/    (server SDK)
├── python/
│   └── donations-embed/         (Python SDK)
├── go/
│   └── donations-embed/         (Go SDK)
└── cross-sdk-fixtures/          (canonical webhook contract fixtures)
```

This repo is the source of truth — all 5 SDKs are developed and
released here. There is **no** mirror, no upstream internal monorepo,
no cross-project CI plumbing. The pipeline runs real tests and pushes
real artifacts to npm / PyPI / `proxy.golang.org`.

## Pipeline overview

```
stages: test → security → publish
```

| Trigger | Stages that fire |
|---|---|
| Merge request | `test` (only the languages whose subtree changed) |
| Push to `main` | `test` (only the languages whose subtree changed) |
| Release tag (e.g. `node/donations-embed/v1.0.0`) | ALL `test` jobs + that package's `security` job + that package's `publish` job |

### Stage: `test`

One job per language. Each is gated by `changes:` so a Python-only edit
does not run Go tests on every commit. On a release tag, ALL three
fire as defense in depth before any publish lands.

| Job | Image | What it runs |
|---|---|---|
| `test:node` | `node:25-alpine` | `pnpm install` + `pnpm -r typecheck` + `pnpm -r lint` + `pnpm -r build` + `pnpm -r test` |
| `test:python` | `python:3.13-alpine` | `uv venv` + `uv pip install -e .[dev]` + `ruff check` + `pytest -v` |
| `test:go` | `golang:1.22-alpine` | `go mod download` + `go vet` + `gofmt -l` + `go build` + `go test ./... -race -count=1 -v` |

### Stage: `security`

Stringent gate suite per package. Tag-pushes only. The harness
(`ci/security-gates.sh`) auto-detects package type and applies the
appropriate gates:

| Gate | Node | Python | Go |
|---|:--:|:--:|:--:|
| `secrets-scan` (gitleaks) | yes | yes | yes |
| `license-check` (LICENSE present + MIT + manifest field) | yes | yes | yes |
| `path-leak-scan` (no `/Users/`, `/home/`, etc.) | yes | yes | yes |
| `vendor-leak-scan` (no NMI/Plaid/etc. outside URL strings & comments) | yes | yes | yes |
| `vuln-scan` (`npm audit` / `pip-audit` / `govulncheck`) | yes | yes | yes |
| `repro-build` (build twice, sha256 compare) | yes | (SOURCE_DATE_EPOCH) | yes |
| `sri-verify` (subresource-integrity manifest) | embed only | — | — |
| `sbom-verify` (CycloneDX 1.5+ generation + integrity) | embed only | — | — |
| `tarball-audit` (verify nothing extraneous shipped) | yes | yes | — |
| `tag-version-match` (tag version == manifest version) | yes | yes | yes (path) |

The `tag-version-match` gate is configured per job with
`TAG_VERSION_MATCH_PREFIX` and `TAG_VERSION_MATCH_SEPARATOR` so it
accepts the public-mirror tag format (`node/donations-embed/v1.0.0`)
rather than the legacy `donations-embed-v1.0.0` format.

### Stage: `publish`

One job per package, fired by its release tag. Each `needs:` its
language's `test` job + its package's `security` job to be green.

| Job | Tag pattern | Publishes to |
|---|---|---|
| `publish:node:donations-embed` | `node/donations-embed/v*` | npm `@1st-flock/donations-embed` |
| `publish:node:donations-embed-react` | `node/donations-embed-react/v*` | npm `@1st-flock/donations-embed-react` |
| `publish:node:donations-embed-node` | `node/donations-embed-node/v*` | npm `@1st-flock/donations-embed-node` |
| `publish:python:donations-embed` | `python/donations-embed/v*` | PyPI `onefirstflock-donations-embed` |
| `publish:go:donations-embed` | `go/donations-embed/v*` | (no publish — `proxy.golang.org` resolves directly off the git tag; the job re-runs vet/build/test as a final smoke and prints the consumer install command) |

## Tag formats

| Subtree | Tag pattern | Example |
|---|---|---|
| `node/donations-embed/` | `^node/donations-embed/v\d+\.\d+\.\d+$` | `node/donations-embed/v1.2.3` |
| `node/donations-embed-react/` | `^node/donations-embed-react/v\d+\.\d+\.\d+$` | `node/donations-embed-react/v1.0.4` |
| `node/donations-embed-node/` | `^node/donations-embed-node/v\d+\.\d+\.\d+$` | `node/donations-embed-node/v0.9.1` |
| `python/donations-embed/` | `^python/donations-embed/v\d+\.\d+\.\d+$` | `python/donations-embed/v1.0.0` |
| `go/donations-embed/` | `^go/donations-embed/v\d+\.\d+\.\d+$` | `go/donations-embed/v1.0.0` |

The Go format (`go/donations-embed/vX.Y.Z`) is **required** by Go's
nested-module convention — the prefix matches the module's subpath
inside the repo so `proxy.golang.org` can resolve
`gitlab.com/1st-flock/donations/go/donations-embed@v1.0.0` to the
correct tag.

## Customer install paths

| SDK | Install command |
|---|---|
| `@1st-flock/donations-embed` | `npm install @1st-flock/donations-embed` |
| `@1st-flock/donations-embed-react` | `npm install @1st-flock/donations-embed-react` |
| `@1st-flock/donations-embed-node` | `npm install @1st-flock/donations-embed-node` |
| `onefirstflock-donations-embed` | `pip install onefirstflock-donations-embed` |
| Go SDK | `go get gitlab.com/1st-flock/donations/go/donations-embed@v1.0.0` |

## Verification commands (local)

Each language can be verified independently from the repo root:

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

# Go
cd go/donations-embed
go vet ./...
test -z "$(gofmt -l .)"
go build ./...
go test ./... -race -count=1
```

The repo-root security gate suite can also be run locally per package:

```bash
bash ci/security-gates.sh node/donations-embed
bash ci/security-gates.sh node/donations-embed-react
bash ci/security-gates.sh node/donations-embed-node
bash ci/security-gates.sh python/donations-embed
bash ci/security-gates.sh go/donations-embed
```

The `tag-version-match` gate no-ops locally (no `CI_COMMIT_TAG`).

## Required CI variables

The operator must set these once in the project's CI/CD settings
(Settings → CI/CD → Variables). Mark both as **Masked** and
**Protected**.

| Variable | Source | Used by |
|---|---|---|
| `NPM_TOKEN` | npmjs.com → automation token, scope `@1st-flock`, role `Publish` | `publish:node:donations-embed`, `publish:node:donations-embed-react`, `publish:node:donations-embed-node` |
| `PYPI_TOKEN` | pypi.org → API token, scope `onefirstflock-donations-embed` | `publish:python:donations-embed` |

The Go publish path requires no token (it just verifies the tag and
prints the install command; `proxy.golang.org` does the rest).

## Cutting a release

1. Open an MR with the change.
2. Bump the relevant package's version in its manifest:
   - Node → `node/<pkg>/package.json` `version` field
   - Python → `python/donations-embed/pyproject.toml` `[project] version`
   - Go → no manifest version (the tag IS the version)
3. Merge to `main` once the test pipeline is green.
4. Tag the release on `main`:

   ```bash
   git tag node/donations-embed/v1.0.1
   git push origin node/donations-embed/v1.0.1
   ```

5. The tag pipeline runs all test jobs + the package's security gates
   + its publish job. Watch it through to green.

## Reporting issues

File issues at <https://gitlab.com/1st-flock/donations/-/issues>. The
repo is public; security-sensitive reports should be marked
Confidential or emailed to <security@1stflock.com>.
