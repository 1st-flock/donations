#!/usr/bin/env bash
# Provision a fresh sandbox tenant for the donations-embed smoke suite.
#
# Usage:
#   seed-test-tenant.sh local     # boot the main-api orchestrator
#   seed-test-tenant.sh staging   # call the (yet-to-exist) seed endpoint
#
# Reads:
#   MAIN_API_REPO              — path to the main-api worktree (local mode)
#   SANDBOX_DESCRIPTOR_PATH    — where the descriptor JSON lands
#   STAGING_API_URL            — staging mode only
#   SMOKE_TENANT_SEED_TOKEN    — staging mode only
#
# Writes:
#   ${SANDBOX_DESCRIPTOR_PATH} — a JSON blob the specs read
#   /tmp/donations-smoke-orchestrator.log — orchestrator stdout/stderr
#   /tmp/donations-smoke-orchestrator.pid — orchestrator pid (for teardown)
#
# Exits 0 on success, non-zero with stderr explanation on failure.

set -euo pipefail

MODE="${1:-local}"
DESCRIPTOR_PATH="${SANDBOX_DESCRIPTOR_PATH:-/tmp/donations-smoke-sandbox.json}"
ORCH_LOG="/tmp/donations-smoke-orchestrator.log"
ORCH_PID="/tmp/donations-smoke-orchestrator.pid"
SINK_PATH="/tmp/donations-smoke-sink.jsonl"

case "${MODE}" in
  local)
    if [[ -z "${MAIN_API_REPO:-}" ]]; then
      echo "[seed] FAIL: MAIN_API_REPO is required for SMOKE_MODE=local" >&2
      echo "[seed]       e.g. /Users/derekhoward/repos/1st-flock/main-api" >&2
      exit 2
    fi
    if [[ ! -d "${MAIN_API_REPO}/tests/integration/sandbox" ]]; then
      echo "[seed] FAIL: ${MAIN_API_REPO}/tests/integration/sandbox not found" >&2
      exit 2
    fi
    if ! command -v uv >/dev/null 2>&1; then
      echo "[seed] FAIL: uv (Python package manager) is required for SMOKE_MODE=local" >&2
      echo "[seed]       install: curl -LsSf https://astral.sh/uv/install.sh | sh" >&2
      exit 2
    fi

    # Kill any stale orchestrator from a prior run.
    if [[ -f "${ORCH_PID}" ]]; then
      stale_pid="$(cat "${ORCH_PID}")"
      if kill -0 "${stale_pid}" 2>/dev/null; then
        echo "[seed] killing stale orchestrator pid=${stale_pid}"
        kill "${stale_pid}" || true
        sleep 2
      fi
      rm -f "${ORCH_PID}"
    fi
    rm -f "${DESCRIPTOR_PATH}" "${ORCH_LOG}" "${SINK_PATH}"

    echo "[seed] booting orchestrator from ${MAIN_API_REPO}"
    cd "${MAIN_API_REPO}"
    LOCAL_DEV=true nohup uv run python -m tests.integration.sandbox._orchestrator \
      --out "${DESCRIPTOR_PATH}" \
      --sink "${SINK_PATH}" \
      --origin "localhost:*" \
      > "${ORCH_LOG}" 2>&1 &
    pid=$!
    echo "${pid}" > "${ORCH_PID}"
    echo "[seed] orchestrator pid=${pid}, log=${ORCH_LOG}"

    # Poll for descriptor — orchestrator writes it only after uvicorn +
    # webhook sink + DB seed all succeed.
    for i in $(seq 1 90); do
      if [[ -f "${DESCRIPTOR_PATH}" ]]; then
        echo "[seed] descriptor written: ${DESCRIPTOR_PATH}"
        exit 0
      fi
      if ! kill -0 "${pid}" 2>/dev/null; then
        echo "[seed] FAIL: orchestrator died during boot. Last 60 log lines:" >&2
        tail -n 60 "${ORCH_LOG}" >&2
        exit 1
      fi
      sleep 1
    done
    echo "[seed] FAIL: orchestrator never wrote ${DESCRIPTOR_PATH}. Last 60 log lines:" >&2
    tail -n 60 "${ORCH_LOG}" >&2
    kill "${pid}" 2>/dev/null || true
    exit 1
    ;;

  staging)
    if [[ -z "${STAGING_API_URL:-}" ]]; then
      echo "[seed] FAIL: STAGING_API_URL is required for SMOKE_MODE=staging" >&2
      exit 2
    fi
    if [[ -z "${SMOKE_TENANT_SEED_TOKEN:-}" ]]; then
      echo "[seed] FAIL: SMOKE_TENANT_SEED_TOKEN is required for SMOKE_MODE=staging" >&2
      exit 2
    fi
    case "${STAGING_API_URL}" in
      *staging*|http://localhost*|http://127.0.0.1*) ;;
      *)
        echo "[seed] FAIL: STAGING_API_URL=${STAGING_API_URL} does not look like staging." >&2
        echo "[seed]       Refusing to seed against a non-staging host." >&2
        exit 2
        ;;
    esac

    cat >&2 <<'EOF'
[seed] FAIL: SMOKE_MODE=staging is not yet operational.

The smoke suite requires a sandbox-only seed endpoint on the staging API:

    POST ${STAGING_API_URL}/v1/_sandbox/seed-test-org
    Authorization: Bearer ${SMOKE_TENANT_SEED_TOKEN}

This endpoint is a v1.0.x follow-up. See donations/E2E-RUNBOOK.md
Phase A6 for the documented gap. Until it ships, run the smoke locally:

    SMOKE_MODE=local npm run smoke
EOF
    exit 3
    ;;

  *)
    echo "[seed] FAIL: unknown mode '${MODE}'. Use 'local' or 'staging'." >&2
    exit 2
    ;;
esac
