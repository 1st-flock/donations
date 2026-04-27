# CI matrix — `gitlab.com/1st-flock/donations`

This is the **public source-availability mirror** for the 1st Flock
donations SDK family — three runtime targets in one repo:

```
gitlab.com/1st-flock/donations.git
├── node/
│   ├── donations-embed/         (mirrored from libraries-node-donations-embed)
│   ├── donations-embed-react/   (mirrored from libraries-node-donations-embed)
│   └── donations-embed-node/    (mirrored from libraries-node-donations-embed)
├── python/
│   └── donations-embed/         (mirrored from libraries-python-donations-embed)
└── go/
    └── donations-embed/         (mirrored from libraries-go-donations-embed)
```

Source of truth for development is the corresponding internal monorepo.
Each internal monorepo runs the full **stringent security gate suite**
before mirroring; this repo re-runs a tighter subset of those gates on
every push as defense in depth — so a corrupted mirror, manual push, or
tampered branch cannot reach the public package indices (npm / PyPI /
`proxy.golang.org`) without re-validation.

## Defense-in-depth gates

All gates fail hard — there is no soft-fail mode.

### Always-on (every push, MR, tag)

| Job | Image | Purpose |
|---|---|---|
| `security:secrets-scan` | `zricethezav/gitleaks:latest` | gitleaks against the working tree — fail on any committed credential. |
| `security:license-check` | `alpine:latest` | Top-level `LICENSE` present, MIT, copyright "1st Flock". |
| `security:path-leak-scan` | `alpine:latest` | No `/Users/`, `/home/`, `/root/`, `/private/var/folders/` strings in shipped files. |
| `security:vendor-leak-scan` | `alpine:latest` | No NMI / Plaid / Cloudflare / Anthropic / Stripe / Braintree / Adyen in customer-facing strings (allowed in URLs and `//` / `#` single-line comments). |

### Scoped per subtree (only when that subtree changed, plus on its tag)

| Job | Triggers on | Purpose |
|---|---|---|
| `test:go` | `changes: go/donations-embed/**/*` + tag `go/donations-embed/v*` | go vet + gofmt + go build + go test -race |
| `security:go-vuln` | `changes: go/donations-embed/**/*` + tag `go/donations-embed/v*` | `govulncheck ./...` |

The Node and Python subtrees do not currently have language-specific
test/vuln gates here because customers consume those packages from
npm / PyPI rather than from this repo's tree. The internal monorepo
runs the full per-language gate suite before the source mirror is
pushed, and this repo's always-on gates catch everything (secrets,
license, path leaks, vendor leaks) that the source-tree mirror can
introduce.

## Mirror flow (upstream)

```
Internal monorepo                                      This (public) repo
──────────────────                                     ─────────────────
  developer commits + pushes
  release tag (e.g. donations-embed-v1.2.3)
                │
                ▼
  test:<lang>:donations-embed (per-language test suite)
                │
                ▼
  security-gates:donations-embed
   (stringent gate suite)
                │
                ▼
  publish:<lang>:<package>:registry  ──► npm / PyPI
                │
                ▼
  publish:<lang>:<package>:mirror    ──► git push to gitlab.com/1st-flock/donations
                                            (subtree replaced atomically;
                                             tag pushed in this repo's
                                             public format, see "Tag formats" below)
                                                       │
                                                       ▼
                                             THIS PIPELINE RUNS
                                             (always-on + per-subtree gates)
                                                       │
                                                       ▼
                                       Customers `git clone --branch <tag>`
                                       or `go get` resolves directly off
                                       the Go module subpath tag.
```

## Tag formats

Each subtree is tagged with its public-style prefix so the layout reads
naturally on the GitLab tag list and (for Go) so the module proxy can
resolve subpath tags.

| Subtree | Tag prefix | Example |
|---|---|---|
| `node/donations-embed/` | `node/donations-embed/v` | `node/donations-embed/v1.2.3` |
| `node/donations-embed-react/` | `node/donations-embed-react/v` | `node/donations-embed-react/v1.0.4` |
| `node/donations-embed-node/` | `node/donations-embed-node/v` | `node/donations-embed-node/v0.9.1` |
| `python/donations-embed/` | `python/donations-embed/v` | `python/donations-embed/v1.0.0` |
| `go/donations-embed/` | `go/donations-embed/v` | `go/donations-embed/v1.0.0` |

The Go format (`go/donations-embed/v1.0.0`) is **required** by Go's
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

The Go consumption path reads directly from this repo via
`proxy.golang.org`. The four npm + PyPI packages are consumed from
their respective registries; this repo is provided so customers can
audit, fork, or pin the source at any released tag.

## Verification commands (local)

```bash
# Go subtree (full test + vuln scan)
cd go/donations-embed
go vet ./...
test -z "$(gofmt -l .)"
go build ./...
go test ./... -race -count=1
go install golang.org/x/vuln/cmd/govulncheck@latest
govulncheck ./...

# Always-on gates (from repo root)
gitleaks detect --source=. --no-git --redact -v --no-banner
test -f LICENSE && grep -q '^MIT License' LICENSE
grep -rEn '(/Users/[A-Za-z0-9._-]+/|/home/[A-Za-z0-9._-]+/|/root/|/private/var/folders/)' \
  --include='*.go' --include='*.ts' --include='*.tsx' --include='*.py' --include='*.md' \
  --exclude-dir=.git . && echo 'FAIL' || echo 'OK'
```

## Required secrets

None. All publish writes from internal monorepos use GitLab's
auto-injected `CI_JOB_TOKEN` plus a one-time cross-project allowlist
on this repo:

> Settings → CI/CD → Job token permissions → Allowlist:
>   - `gitlab.com/1st-flock/libraries-node-donations-embed` (push, push tags)
>   - `gitlab.com/1st-flock/libraries-python-donations-embed` (push, push tags)
>   - `gitlab.com/1st-flock/libraries-go-donations-embed` (push, push tags)

This pipeline itself uses only public Docker images and the
auto-provided `CI_JOB_TOKEN`. Nothing to rotate.

## Reporting issues

If a public mirror lands a corrupt subtree, **file the bug in the
internal monorepo** for that language. Fixes go upstream and the next
release cycle will overwrite this repo's subtree from the new tag.
