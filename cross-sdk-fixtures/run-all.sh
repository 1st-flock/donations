#!/usr/bin/env bash
#
# Cross-SDK contract test runner (Plan 5F).
#
# Replays cross-sdk-fixtures/webhook-events.json through the Node, Python,
# and Go SDK contract tests in sequence. Exit code is the OR of the three
# suites — any failure is a contract drift between the SDKs and main-api's
# webhook signer.
#
# This script also keeps the per-SDK fixture copies in sync. The
# canonical fixture lives in libraries-python-donations-embed (this
# directory); identical copies are committed at:
#
#   - libraries-node-donations-embed/cross-sdk-fixtures/webhook-events.json
#   - libraries-go-donations-embed/cross-sdk-fixtures/webhook-events.json
#
# Each SDK loads its local copy so CI checking out a single repo still has
# the bytes available. The runner cp's the canonical version forward
# before running the suites — if the per-SDK copies were edited by hand
# the runner would silently overwrite them, so always edit the canonical
# file in libraries-python-donations-embed.
#
# Usage:
#   ./run-all.sh

set -o pipefail

# Resolve all paths relative to the canonical fixture directory so the
# script works no matter where it's invoked from.
CANONICAL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${CANONICAL_DIR}/../.." && pwd)"

PYTHON_WORKTREE="${ROOT_DIR}/libraries-python-donations-embed"
NODE_WORKTREE="${ROOT_DIR}/libraries-node-donations-embed"
GO_WORKTREE="${ROOT_DIR}/libraries-go-donations-embed"

CANONICAL_FIXTURE="${CANONICAL_DIR}/webhook-events.json"
NODE_FIXTURE="${NODE_WORKTREE}/cross-sdk-fixtures/webhook-events.json"
GO_FIXTURE="${GO_WORKTREE}/cross-sdk-fixtures/webhook-events.json"

if [[ ! -f "${CANONICAL_FIXTURE}" ]]; then
  echo "FATAL: canonical fixture missing at ${CANONICAL_FIXTURE}" >&2
  exit 2
fi

# Mirror the canonical fixture into the Node and Go worktrees so each
# SDK's contract test can load its sibling copy. Idempotent — cp is a
# no-op when contents match.
mkdir -p "$(dirname "${NODE_FIXTURE}")" "$(dirname "${GO_FIXTURE}")"
cp "${CANONICAL_FIXTURE}" "${NODE_FIXTURE}"
cp "${CANONICAL_FIXTURE}" "${GO_FIXTURE}"

echo "==> Cross-SDK contract runner"
echo "    canonical: ${CANONICAL_FIXTURE}"
echo "    mirrors:   ${NODE_FIXTURE}"
echo "               ${GO_FIXTURE}"
echo

# Track per-SDK result as plain strings (bash 3 on macOS lacks `declare -A`).
RESULT_PYTHON=""
RESULT_NODE=""
RESULT_GO=""

# Python ----------------------------------------------------------------------
echo "==> Python: pytest tests/test_cross_sdk_contract.py"
pushd "${PYTHON_WORKTREE}/donations-embed" >/dev/null
if uv run pytest tests/test_cross_sdk_contract.py -v; then
  RESULT_PYTHON="PASS"
else
  RESULT_PYTHON="FAIL"
fi
popd >/dev/null
echo

# Node ------------------------------------------------------------------------
echo "==> Node: pnpm test cross_sdk_contract"
pushd "${NODE_WORKTREE}/donations-embed-node" >/dev/null
if pnpm test cross_sdk_contract; then
  RESULT_NODE="PASS"
else
  RESULT_NODE="FAIL"
fi
popd >/dev/null
echo

# Go --------------------------------------------------------------------------
echo "==> Go: go test -run TestCrossSDKContract"
pushd "${GO_WORKTREE}/donations-embed" >/dev/null
if go test -run TestCrossSDKContract -v ./...; then
  RESULT_GO="PASS"
else
  RESULT_GO="FAIL"
fi
popd >/dev/null
echo

# Summary ---------------------------------------------------------------------
echo "==> Summary"
printf "    Python:  %s\n" "${RESULT_PYTHON}"
printf "    Node:    %s\n" "${RESULT_NODE}"
printf "    Go:      %s\n" "${RESULT_GO}"

EXIT_CODE=0
[[ "${RESULT_PYTHON}" == "PASS" ]] || EXIT_CODE=1
[[ "${RESULT_NODE}" == "PASS" ]] || EXIT_CODE=1
[[ "${RESULT_GO}" == "PASS" ]] || EXIT_CODE=1

if [[ "${EXIT_CODE}" -ne 0 ]]; then
  echo
  echo "FAIL: at least one SDK's contract test did not pass." >&2
  echo "      A red Python/Node/Go test means the SDK's webhook verifier" >&2
  echo "      drifted from main-api's signer. Investigate before publishing." >&2
fi

exit "${EXIT_CODE}"
