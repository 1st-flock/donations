#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# vuln-scan.sh — gate 5: dependency vulnerability scanning.
#
# Per-language tooling:
#   - Node:   `npm audit --omit=dev --audit-level=high`  (or pnpm equiv)
#   - Python: `pip-audit --strict`
#   - Go:     `govulncheck ./...`
#
# All three FAIL HARD on any high/critical advisory. We do not
# distinguish "fix available" from "no fix available" — an unfixable
# advisory is still a release blocker because we have to make a
# conscious decision to either upgrade past the affected dep or
# explicitly accept the risk in writing. The gate's job is to surface
# the decision; it is not the gate's job to make the risk call.
#
# To bypass the gate for an advisory the team has explicitly accepted,
# add an exception in the per-tool config (npm: .npmaudit.json /
# audit-resolve.json; pip: .pip-audit-ignore; go: not directly
# supported — pin past the advisory or upgrade). Bypasses MUST be
# committed and reviewed.
# ---------------------------------------------------------------------------
set -euo pipefail

PACKAGE_DIR="${1:?package_dir required}"
PACKAGE_TYPE="${2:?package_type required}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG_PATH="${REPO_ROOT}/${PACKAGE_DIR}"

echo "vuln-scan: package=${PACKAGE_DIR} type=${PACKAGE_TYPE}"

case "${PACKAGE_TYPE}" in
  node)
    if command -v pnpm >/dev/null 2>&1; then
      # pnpm audit --prod scans only production deps. The exit code is
      # non-zero when any advisory at the requested level is found.
      #
      # NOTE: `pnpm <-w cmd>` audit doesn't support `--filter` in pnpm v9
      # (the audit command isn't workspace-aware in that way). Cd into
      # the package and run audit directly — pnpm picks up the
      # workspace lockfile transparently and scopes to the resolved
      # dep tree of the current package.
      cd "${PKG_PATH}"
      echo "vuln-scan: running pnpm audit --audit-level=high --prod (cwd=${PKG_PATH})"
      pnpm audit --audit-level=high --prod
    elif command -v npm >/dev/null 2>&1; then
      cd "${PKG_PATH}"
      echo "vuln-scan: running npm audit --omit=dev --audit-level=high"
      npm audit --omit=dev --audit-level=high
    else
      echo "ERROR: neither pnpm nor npm on PATH; cannot run vuln scan" >&2
      exit 120
    fi
    ;;
  python)
    cd "${PKG_PATH}"
    if ! command -v uv >/dev/null 2>&1; then
      echo "ERROR: uv not on PATH; cannot run vuln scan in Python package" >&2
      exit 121
    fi
    # Install pip-audit into the project's venv. The --strict flag treats
    # any vulnerability as a non-zero exit — exactly what we want.
    #
    # We can't run `pip-audit` against the live env: the package being
    # published is installed editable (`uv pip install -e .`) and pip-audit
    # errors on editable distributions even with `--skip-editable`
    # ('distribution marked as editable'). Instead, freeze the env to a
    # requirements file with --exclude-editable and audit that.
    uv pip install --quiet pip-audit
    # busybox mktemp doesn't accept a .txt suffix in the template;
    # generate a base path then redirect to one with the .txt extension.
    REQ_FILE_BASE="$(mktemp /tmp/donations-embed-requirements.XXXXXX)"
    REQ_FILE="${REQ_FILE_BASE}.txt"
    mv "${REQ_FILE_BASE}" "${REQ_FILE}"
    trap 'rm -f "${REQ_FILE}"' EXIT
    uv pip freeze --exclude-editable > "${REQ_FILE}"
    echo "vuln-scan: auditing $(wc -l < "${REQ_FILE}" | tr -d ' ') non-editable deps from frozen env"
    echo "vuln-scan: running uv run pip-audit -r ${REQ_FILE} --strict"
    uv run pip-audit -r "${REQ_FILE}" --strict
    ;;
  go)
    cd "${PKG_PATH}"
    if ! command -v govulncheck >/dev/null 2>&1; then
      # Install on demand — govulncheck is a pure-Go tool that builds
      # in seconds. We pin to @latest on the assumption the runner has
      # network egress to proxy.golang.org (which it must, to publish).
      if ! command -v go >/dev/null 2>&1; then
        echo "ERROR: go not on PATH; cannot install govulncheck" >&2
        exit 122
      fi
      echo "vuln-scan: installing govulncheck"
      go install golang.org/x/vuln/cmd/govulncheck@latest
      # Add GOPATH/bin to PATH so the just-installed binary is reachable.
      export PATH="${PATH}:$(go env GOPATH)/bin"
    fi
    echo "vuln-scan: running govulncheck ./..."
    govulncheck ./...
    ;;
  *)
    echo "ERROR: vuln-scan does not understand package type '${PACKAGE_TYPE}'" >&2
    exit 123
    ;;
esac

echo "vuln-scan: no high/critical vulnerabilities"
