#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# vuln-scan.sh — gate 5: dependency vulnerability scanning.
#
# Per-language tooling:
#   - Node:   osv-scanner over pnpm-lock.yaml, gated on HIGH/CRITICAL
#             (CVSS >= 7.0) in the package's PRODUCTION dep subtree.
#             (Replaced `pnpm audit --prod` after npm retired its audit
#             REST endpoint — it now 410s. osv-scanner uses OSV.dev.)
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
# add its GHSA/CVE id to ci/vuln-scan-ignore.txt (Node), .pip-audit-ignore
# (Python), or pin past it (Go — not directly supported). Bypasses MUST be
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
    # npm retired its audit REST endpoint (it now returns 410 Gone —
    # "use the bulk advisory endpoint instead"), which broke `pnpm audit`
    # (and `npm audit` against that path). Scan the workspace lockfile
    # with osv-scanner (OSV.dev database — no dependency on npm's retired
    # endpoint) and gate on HIGH/CRITICAL (CVSS >= 7.0) advisories that
    # affect THIS package's PRODUCTION dependency subtree only. Dev /
    # build / test deps don't ship, so they don't block a release — this
    # preserves the old `pnpm audit --prod --audit-level=high` scoping.
    # Accepted advisories go in ci/vuln-scan-ignore.txt (committed +
    # reviewed), matching the original "bypasses must be committed" rule.
    if ! command -v osv-scanner >/dev/null 2>&1; then
      echo "ERROR: osv-scanner not on PATH; cannot run vuln scan" >&2
      exit 120
    fi
    if ! command -v pnpm >/dev/null 2>&1; then
      echo "ERROR: pnpm not on PATH; cannot resolve the production dep tree" >&2
      exit 120
    fi
    PKG_NAME="$(node -p "require('${PKG_PATH}/package.json').name")"
    LOCKFILE="${REPO_ROOT}/pnpm-lock.yaml"
    IGNORE_FILE="${REPO_ROOT}/ci/vuln-scan-ignore.txt"
    PROD_TREE="$(mktemp)"
    OSV_JSON="$(mktemp)"
    echo "vuln-scan: osv-scanner over ${LOCKFILE}; gating HIGH/CRITICAL in ${PKG_NAME} production deps"
    # A non-zero pnpm exit means the prod tree couldn't be resolved (a real
    # error). An empty-but-successful result means the package genuinely has
    # no production dependencies (a thin wrapper) — nothing to audit, which
    # the python gate below treats as a pass.
    if ! ( cd "${REPO_ROOT}" && pnpm --filter "${PKG_NAME}" list --prod --depth Infinity --json ) > "${PROD_TREE}" 2>/dev/null; then
      echo "vuln-scan: FAIL — could not resolve the production dep tree for ${PKG_NAME}" >&2
      rm -f "${PROD_TREE}" "${OSV_JSON}"
      exit 124
    fi
    # osv-scanner exits non-zero on ANY advisory (incl. dev / low), so
    # don't let `set -e` abort here — the prod + severity gate below is
    # what decides pass/fail.
    osv-scanner scan source --lockfile="${LOCKFILE}" --format json --output-file "${OSV_JSON}" >/dev/null 2>&1 || true
    set +e
    python3 - "${PROD_TREE}" "${OSV_JSON}" "${IGNORE_FILE}" <<'PYGATE'
import json, os, sys

prod_tree_path, osv_path, ignore_path = sys.argv[1], sys.argv[2], sys.argv[3]

ignored = set()
if os.path.exists(ignore_path):
    for line in open(ignore_path):
        line = line.split("#", 1)[0].strip()
        if line:
            ignored.add(line)

# Production dependency set (name@version) for this package, from
# `pnpm list --prod --json` (dev/build/test deps are excluded).
prod = set()
def walk(node):
    for name, info in ((node or {}).get("dependencies") or {}).items():
        version = (info or {}).get("version")
        if version:
            prod.add(f"{name}@{version}")
        walk(info)
try:
    tree = json.load(open(prod_tree_path))
except Exception as exc:  # noqa: BLE001
    print(f"vuln-scan: could not read production dep tree: {exc}", file=sys.stderr)
    sys.exit(124)
for root in (tree if isinstance(tree, list) else [tree]):
    walk(root)
if not prod:
    # pnpm resolved successfully (checked in bash) but the package ships no
    # production dependencies — a thin wrapper. Nothing to audit.
    print("vuln-scan: OK — no production dependencies to audit")
    sys.exit(0)

try:
    osv = json.load(open(osv_path))
except Exception as exc:  # noqa: BLE001
    print(f"vuln-scan: could not read osv-scanner output: {exc}", file=sys.stderr)
    sys.exit(125)

blocking = []
for result in osv.get("results", []):
    for pkg_entry in result.get("packages", []):
        pkg = pkg_entry.get("package", {})
        key = f"{pkg.get('name')}@{pkg.get('version')}"
        if key not in prod:
            continue  # dev / build / test dep — does not ship, not a release blocker
        for group in pkg_entry.get("groups", []):
            try:
                severity = float(group.get("max_severity") or 0)
            except (TypeError, ValueError):
                severity = 0.0
            ids = group.get("ids", [])
            if severity >= 7.0 and not (ids and all(i in ignored for i in ids)):
                blocking.append((key, severity, ",".join(ids)))

if blocking:
    print("vuln-scan: FAIL — HIGH/CRITICAL advisories in production dependencies:", file=sys.stderr)
    for key, severity, ids in blocking:
        print(f"  {key}  CVSS {severity}  {ids}", file=sys.stderr)
    print(
        "Upgrade past the advisory, or accept it in ci/vuln-scan-ignore.txt "
        "(committed + reviewed).",
        file=sys.stderr,
    )
    sys.exit(1)
print(f"vuln-scan: OK — no high/critical advisories across {len(prod)} production deps")
PYGATE
    GATE_RC=$?
    set -e
    rm -f "${PROD_TREE}" "${OSV_JSON}"
    [ "${GATE_RC}" -eq 0 ] || exit "${GATE_RC}"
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
