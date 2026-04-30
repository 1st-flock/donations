#!/usr/bin/env bash
#
# Cross-SDK contract test runner (Plan 5F).
#
# Replays cross-sdk-fixtures/webhook-events.json through the Node and
# Python SDK contract tests in sequence. Exit code is the OR of the two
# suites — any failure is a contract drift between the SDKs and main-api's
# webhook signer.
#
# Source-of-truth layout (post-consolidation):
#
#   donations/                              ← this monorepo
#   ├── cross-sdk-fixtures/
#   │   └── webhook-events.json             ← canonical
#   ├── python/donations-embed/
#   │   └── cross-sdk-fixtures/webhook-events.json   ← mirror
#   └── node/donations-embed-node/
#       └── cross-sdk-fixtures/webhook-events.json   ← mirror
#
# Go SDK was retired in Task #82 — Node + Python are the only supported
# language SDKs. The runner mirrors the canonical fixture forward before
# running each suite — never edit the per-SDK copies by hand, only edit
# this directory's webhook-events.json.
#
# Usage:
#   ./run-all.sh

set -o pipefail

# Resolve all paths relative to the canonical fixture directory so the
# script works no matter where it's invoked from.
CANONICAL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DONATIONS_REPO="$(cd "${CANONICAL_DIR}/.." && pwd)"

PYTHON_SDK="${DONATIONS_REPO}/python/donations-embed"
NODE_SDK="${DONATIONS_REPO}/node/donations-embed-node"

CANONICAL_FIXTURE="${CANONICAL_DIR}/webhook-events.json"
PYTHON_FIXTURE="${PYTHON_SDK}/cross-sdk-fixtures/webhook-events.json"
NODE_FIXTURE="${NODE_SDK}/cross-sdk-fixtures/webhook-events.json"

if [[ ! -f "${CANONICAL_FIXTURE}" ]]; then
  echo "FATAL: canonical fixture missing at ${CANONICAL_FIXTURE}" >&2
  exit 2
fi

# Mirror the canonical fixture into the per-SDK worktrees so each SDK's
# contract test can load its sibling copy. Idempotent — cp is a no-op
# when contents match.
mkdir -p "$(dirname "${PYTHON_FIXTURE}")" "$(dirname "${NODE_FIXTURE}")"
cp "${CANONICAL_FIXTURE}" "${PYTHON_FIXTURE}"
cp "${CANONICAL_FIXTURE}" "${NODE_FIXTURE}"

echo "==> Cross-SDK contract runner"
echo "    canonical: ${CANONICAL_FIXTURE}"
echo "    mirrors:   ${PYTHON_FIXTURE}"
echo "               ${NODE_FIXTURE}"
echo

# Track per-SDK result as plain strings (bash 3 on macOS lacks `declare -A`).
RESULT_PYTHON=""
RESULT_NODE=""

# Python ----------------------------------------------------------------------
echo "==> Python: pytest tests/test_cross_sdk_contract.py"
pushd "${PYTHON_SDK}" >/dev/null
if uv run pytest tests/test_cross_sdk_contract.py -v; then
  RESULT_PYTHON="PASS"
else
  RESULT_PYTHON="FAIL"
fi
popd >/dev/null
echo

# Node ------------------------------------------------------------------------
echo "==> Node: pnpm test cross_sdk_contract"
pushd "${NODE_SDK}" >/dev/null
if pnpm test cross_sdk_contract; then
  RESULT_NODE="PASS"
else
  RESULT_NODE="FAIL"
fi
popd >/dev/null
echo

# Summary ---------------------------------------------------------------------
echo "==> Summary"
printf "    Python:  %s\n" "${RESULT_PYTHON}"
printf "    Node:    %s\n" "${RESULT_NODE}"

EXIT_CODE=0
[[ "${RESULT_PYTHON}" == "PASS" ]] || EXIT_CODE=1
[[ "${RESULT_NODE}" == "PASS" ]] || EXIT_CODE=1

if [[ "${EXIT_CODE}" -ne 0 ]]; then
  echo
  echo "FAIL: at least one SDK's contract test did not pass." >&2
  echo "      A red Python/Node test means the SDK's webhook verifier" >&2
  echo "      drifted from main-api's signer. Investigate before publishing." >&2
fi

exit "${EXIT_CODE}"
