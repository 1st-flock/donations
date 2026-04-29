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

## Single-pipeline-per-release model

**ONE tag** (`vX.Y.Z`) → **ONE pipeline** → **ALL 5 packages publish**
in parallel.

Every release moves all 5 SDKs in lockstep at the same version. The
manifests for `@1st-flock/donations-embed`, `@1st-flock/donations-embed-react`,
`@1st-flock/donations-embed-node`, and `onefirstflock-donations-embed`
all carry the same `version` field; the Go SDK's "version" IS the tag.
The `tag-version-match` security gate enforces this on every tag push.

## Pipeline overview

```
stages: test → security → publish → postpublish
```

```
                    test                  security                publish              postpublish
            ┌───────────────────┐  ┌──────────────────────┐  ┌──────────────┐  ┌─────────────────┐
v1.0.0 ──→  │ test:node         │→ │ security:node:embed  │→ │ publish:embed│  │                 │
            │ test:python       │→ │ security:node:react  │→ │ publish:react│* │                 │
            │ test:go           │→ │ security:node:node   │→ │ publish:node │  │                 │
            │ smoke:e2e:struct  │→ │ security:python      │→ │ publish:r2   │  │                 │
            │ smoke:e2e:full(M) │  │ security:go          │→ │ publish:py   │→ │ publish:go-tag  │
            │ test:r2:dry-run(M)│  │                      │  │ publish:go   │  │                 │
            └───────────────────┘  └──────────────────────┘  └──────────────┘  └─────────────────┘
                                                              * react also needs
                                                                publish:embed (peer-dep)
                                                              publish:r2 needs
                                                                security:node:embed
                                                                + smoke:e2e:structural
```

Job count: 18 total (5 in `test`, 5 in `security`, 6 in `publish`, 1
in `postpublish`, plus the manual `smoke:e2e:full`). On a release tag,
~16 of those run automatically (the manual `smoke:e2e:full` and the
MR-only `test:r2-publish:dry-run` only fire when their conditions are
met).

| Trigger | Stages that fire |
|---|---|
| Merge request | `test` (only the languages whose subtree changed; smoke if `smoke/` changed) |
| Push to `main` | `test` (only the languages whose subtree changed; smoke if `smoke/` changed) |
| Release tag (`vX.Y.Z`) | ALL `test` jobs + ALL `security` jobs + ALL `publish` jobs + `publish:go-tag` |

### Stage: `test`

One job per language, plus the structural smoke. Each language job is
gated by `changes:` so a Python-only edit does not run Go tests on
every commit. On a release tag, ALL fire as defense in depth before
any publish lands.

| Job | Image | What it runs |
|---|---|---|
| `test:node` | `node:25-alpine` | `pnpm install` + `pnpm -r typecheck` + `pnpm -r lint` + `pnpm -r build` + `pnpm -r test` |
| `test:python` | `python:3.13-alpine` | `uv venv` + `uv pip install -e .[dev]` + `ruff check` + `pytest -v` |
| `test:go` | `golang:1.22-alpine` | `go mod download` + `go vet` + `gofmt -l` + `go build` + `go test ./... -race -count=1 -v` |
| `smoke:e2e:structural` | `playwright:v1.49.0-noble` | `tsc --noEmit` + `playwright test --list` + `bash -n` of seed/teardown scripts |
| `smoke:e2e:full` | `playwright:v1.49.0-noble` | manual / scheduled — drives the full runbook against staging |
| `test:r2-publish:dry-run` | `node:25-alpine` | builds the donations-embed bundle + SRI + SBOM, asserts the four CDN-publish files exist + non-zero + hashes match. No remote upload. MR + main only when `node/donations-embed/**` or `.gitlab-ci.yml` changes. |

### Stage: `security`

Stringent gate suite — five parallel jobs, one per package. Tag-pushes
only. Each job `needs:` its language's `test` job to be green. The
harness (`ci/security-gates.sh`) auto-detects package type and applies
the appropriate gates:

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
| `tag-version-match` (tag version == manifest version) | yes | yes | yes (no-op) |

The `tag-version-match` gate now strips the leading `v` from
`${CI_COMMIT_TAG}` and exact-matches against the package's manifest
version. For Go (no manifest version) it validates only the tag shape
and the module path. The legacy `TAG_VERSION_MATCH_PREFIX` /
`TAG_VERSION_MATCH_SEPARATOR` env vars are no longer needed.

### Stage: `publish`

Six parallel publish jobs. Each `needs:` its package's `security`
gate AND `smoke:e2e:structural` to be green. Plus one explicit
ordering edge: the React wrapper waits for the donations-embed publish
to land first (peer-dep race avoidance — see below).

| Job | `needs:` | Publishes to |
|---|---|---|
| `publish:node:donations-embed` | `security:node:donations-embed`, `smoke:e2e:structural` | npm `@1st-flock/donations-embed` |
| `publish:r2:donations-embed` | `security:node:donations-embed`, `smoke:e2e:structural` | CDN object store at `donations-embed-cdn` (4 objects: bundle + sourcemap + SRI + SBOM, all under `donations-embed/v<X.Y.Z>/`). Does NOT touch the `latest/v<MAJOR>.txt` alias — that promotion is manual per the operator runbook. |
| `publish:node:donations-embed-react` | `security:node:donations-embed-react`, `smoke:e2e:structural`, **`publish:node:donations-embed`** | npm `@1st-flock/donations-embed-react` |
| `publish:node:donations-embed-node` | `security:node:donations-embed-node`, `smoke:e2e:structural` | npm `@1st-flock/donations-embed-node` |
| `publish:python:donations-embed` | `security:python:donations-embed`, `smoke:e2e:structural` | PyPI `onefirstflock-donations-embed` |
| `publish:go:donations-embed` | `security:go:donations-embed`, `smoke:e2e:structural` | (verify only — no token; the actual publish is the subpath tag in postpublish) |

**Why React needs to wait for the embed publish**:
`@1st-flock/donations-embed-react` declares
`peerDependencies: { "@1st-flock/donations-embed": "^1.0.0" }`. If the
React wrapper lands on npm before the embed in the ~10-second
publish-propagation window, customers `npm install`ing the wrapper hit
an unsatisfied peer dep. The explicit `needs:` ordering removes the
race entirely. `publish:node:donations-embed-node` is independent (no
peer dep on the embed); `publish:python` and `publish:go` are fully
independent.

### Stage: `postpublish`

One job: `publish:go-tag`. Pushes the Go-format subpath tag
(`go/donations-embed/vX.Y.Z`) at the same SHA as the release tag.

**Why this exists**: Go's nested-module convention requires that the
tag for `gitlab.com/1st-flock/donations/go/donations-embed@v1.0.0` be
`go/donations-embed/v1.0.0` (the module subpath followed by the
version). Without this auto-pushed tag, `proxy.golang.org` cannot
resolve the Go SDK at the new version.

**Authentication**: uses `CI_JOB_TOKEN`, which is auto-provisioned per
job and permitted to push tags within the same project. No operator
setup needed.

**Recursion guard** (two layers, belt-and-suspenders):

1. The `git push -o ci.skip ...` flag explicitly tells GitLab not to
   fire a sub-pipeline for the new tag.
2. The `rules:` clause on `publish:go-tag` only matches the bare
   release tag (`^v\d+\.\d+\.\d+(-...)?$`). The auto-pushed
   `go/donations-embed/vX.Y.Z` tag does NOT match this regex, so even
   if `ci.skip` is ever stripped (e.g. by a future GitLab change),
   this job cannot recurse.

The job is also idempotent — if the subpath tag already exists at the
right SHA (e.g. on a manual job re-run after a transient failure), it
logs and exits 0 without re-pushing.

## Tag formats

| Tag | Pattern | Example | Created by |
|---|---|---|---|
| Release tag | `^v\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$` | `v1.0.0`, `v1.2.3-rc.1`, `v2.0.0-alpha.5` | Operator (manual `git tag` + `git push`) |
| Go subpath tag | `^go/donations-embed/v\d+\.\d+\.\d+(-...)?$` | `go/donations-embed/v1.0.0` | `publish:go-tag` job (auto, with `ci.skip`) |

Pre-release suffixes (`-alpha.1`, `-rc.2`, `-beta.0+build.5`, etc.)
are allowed on the release tag — useful for testing.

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
(Settings → CI/CD → Variables). Mark every entry as **Masked** and
**Protected**.

| Variable | Source | Used by |
|---|---|---|
| `NPM_TOKEN` | npmjs.com → automation token, scope `@1st-flock`, role `Publish` | `publish:node:donations-embed`, `publish:node:donations-embed-react`, `publish:node:donations-embed-node` |
| `PYPI_TOKEN` | pypi.org → API token. Must be **account-scoped** for the very first publish (PyPI scoped tokens require the project to already exist on the index); after the first publish, can be narrowed to `onefirstflock-donations-embed` scope. | `publish:python:donations-embed` |
| `CLOUDFLARE_API_TOKEN` | edge-platform dashboard → My Profile → API Tokens → Custom token, scope **Account → Workers R2 Storage → Edit** only. See [`docs/operators/r2-publish-setup.md`](docs/operators/r2-publish-setup.md) for the click-by-click. | `publish:r2:donations-embed` |
| `CLOUDFLARE_ACCOUNT_ID` | edge-platform dashboard → Workers & Pages → top-right copy button | `publish:r2:donations-embed` |

The Go publish path requires no token. `publish:go-tag` uses
`CI_JOB_TOKEN`, which is auto-provisioned per job; no operator setup
needed.

For the full operator-facing variable reference (rotation, sources,
masking semantics) see
[`docs/operators/CI-VARIABLES.md`](docs/operators/CI-VARIABLES.md).

## Cutting a release

1. Open an MR with the change.
2. Bump the version in **every** manifest in lockstep:
   - Node → `node/donations-embed/package.json` `version` field
   - Node → `node/donations-embed-react/package.json` `version` field
   - Node → `node/donations-embed-node/package.json` `version` field
   - Python → `python/donations-embed/pyproject.toml` `[project] version`
   - Go → no manifest bump needed (tag IS the version)
3. Merge to `main` once the test pipeline is green.
4. Tag the release on `main`:

   ```bash
   git tag v1.0.1
   git push origin v1.0.1
   ```

5. The single tag pipeline runs: ALL test jobs + ALL security gates +
   ALL publish jobs + the `publish:go-tag` postpublish. Watch it
   through to green.

6. Verify customer install paths post-publish:

   ```bash
   npm view @1st-flock/donations-embed version          # should be 1.0.1
   npm view @1st-flock/donations-embed-react version    # should be 1.0.1
   npm view @1st-flock/donations-embed-node version     # should be 1.0.1
   pip index versions onefirstflock-donations-embed     # should list 1.0.1
   GOPROXY=https://proxy.golang.org go list -m -versions \
       gitlab.com/1st-flock/donations/go/donations-embed
   ```

## Reporting issues

File issues at <https://gitlab.com/1st-flock/donations/-/issues>. The
repo is public; security-sensitive reports should be marked
Confidential or emailed to <security@1stflock.com>.
