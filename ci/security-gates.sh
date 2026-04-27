#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# security-gates.sh — entrypoint for the publish-time security gate suite.
#
# Usage:
#   bash ci/security-gates.sh <package_dir>
#
# <package_dir> is the path to the package whose publish is being gated,
# relative to the repo root (e.g. `donations-embed`, `donations-embed-node`,
# `donations-embed-react`).
#
# The script auto-detects the package type from the files present in
# <package_dir>:
#   - package.json   → Node/npm package
#   - pyproject.toml → Python package
#   - go.mod         → Go module
#
# Then it runs every gate appropriate to that type and exits non-zero on
# the first failure. Each gate prints what it checked + the result so the
# CI log lets a reviewer audit the audit.
#
# Gates run (and which package types they apply to):
#
#   1.  secrets-scan      — all (gitleaks)
#   2.  license-check     — all (LICENSE file + manifest license field)
#   3.  path-leak-scan    — all (filesystem path leaks in shipped files)
#   4.  vendor-leak-scan  — all (third-party vendor names in customer-facing strings)
#   5.  vuln-scan         — npm-audit (Node) / pip-audit (Python) / govulncheck (Go)
#   6.  repro-build       — Node (build twice, sha256, compare)
#   7.  sri-verify        — Node @1st-flock/donations-embed only (SRI manifest)
#   8.  sbom-verify       — Node @1st-flock/donations-embed only (CycloneDX 1.5+)
#   9.  tarball-audit     — Node + Python (verify nothing extraneous shipped)
#   10. tag-version-match — all (CI_COMMIT_TAG / GITHUB_REF_NAME matches manifest version)
#
# Exit codes: 0 = all gates green, non-zero = first gate that failed (the
# script does NOT continue after a failure).
# ---------------------------------------------------------------------------
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <package_dir>" >&2
  exit 64
fi

PACKAGE_DIR="$1"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GATES_DIR="${REPO_ROOT}/ci/gates"

if [[ ! -d "${REPO_ROOT}/${PACKAGE_DIR}" ]]; then
  echo "ERROR: package directory '${PACKAGE_DIR}' not found under repo root '${REPO_ROOT}'" >&2
  exit 65
fi

# Detect the package type. We don't allow a directory to be more than one
# type — that would mean we have an ambiguous publish target.
TYPE=""
if [[ -f "${REPO_ROOT}/${PACKAGE_DIR}/package.json" ]]; then
  TYPE="node"
fi
if [[ -f "${REPO_ROOT}/${PACKAGE_DIR}/pyproject.toml" ]]; then
  if [[ -n "${TYPE}" ]]; then
    echo "ERROR: ${PACKAGE_DIR} contains both package.json and pyproject.toml; refusing to guess" >&2
    exit 66
  fi
  TYPE="python"
fi
if [[ -f "${REPO_ROOT}/${PACKAGE_DIR}/go.mod" ]]; then
  if [[ -n "${TYPE}" ]]; then
    echo "ERROR: ${PACKAGE_DIR} contains both go.mod and another manifest; refusing to guess" >&2
    exit 66
  fi
  TYPE="go"
fi
if [[ -z "${TYPE}" ]]; then
  echo "ERROR: cannot detect package type for ${PACKAGE_DIR} (no package.json/pyproject.toml/go.mod)" >&2
  exit 67
fi

echo "================================================================"
echo "security-gates: package=${PACKAGE_DIR} type=${TYPE}"
echo "================================================================"

# Cosmetic: also print the resolved tag (if available) for traceability.
TAG="${CI_COMMIT_TAG:-${GITHUB_REF_NAME:-<no-tag>}}"
echo "tag=${TAG}"
echo

run_gate() {
  local name="$1"
  shift
  local script="${GATES_DIR}/${name}.sh"

  if [[ ! -x "${script}" ]]; then
    echo "ERROR: gate '${name}' not found or not executable at ${script}" >&2
    return 70
  fi

  echo "----------------------------------------------------------------"
  echo "[gate] ${name}"
  echo "----------------------------------------------------------------"
  bash "${script}" "${PACKAGE_DIR}" "${TYPE}" "$@"
  echo "[gate] ${name}: PASS"
  echo
}

# Common gates — apply to every package type.
run_gate "secrets-scan"
run_gate "license-check"
run_gate "path-leak-scan"
run_gate "vendor-leak-scan"

# Type-specific gates.
case "${TYPE}" in
  node)
    run_gate "vuln-scan"
    run_gate "repro-build"
    # SRI + SBOM apply to the browser embed only — the script no-ops
    # for the React/Node SDKs because they don't ship dist/sri.json.
    run_gate "sri-verify"
    run_gate "sbom-verify"
    run_gate "tarball-audit"
    run_gate "tag-version-match"
    ;;
  python)
    run_gate "vuln-scan"
    run_gate "tarball-audit"
    run_gate "tag-version-match"
    ;;
  go)
    run_gate "vuln-scan"
    run_gate "repro-build"
    run_gate "tag-version-match"
    ;;
  *)
    echo "ERROR: unknown package type '${TYPE}'" >&2
    exit 71
    ;;
esac

echo "================================================================"
echo "security-gates: ALL PASS for ${PACKAGE_DIR}"
echo "================================================================"
