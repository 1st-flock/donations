#!/usr/bin/env bash
# Tear down the sandbox tenant created by seed-test-tenant.sh.
# Idempotent: succeeds if there's nothing to tear down.

set -uo pipefail

DESCRIPTOR_PATH="${SANDBOX_DESCRIPTOR_PATH:-/tmp/donations-smoke-sandbox.json}"
ORCH_PID="/tmp/donations-smoke-orchestrator.pid"
SINK_PATH="/tmp/donations-smoke-sink.jsonl"

echo "[teardown] starting"

if [[ -f "${ORCH_PID}" ]]; then
  pid="$(cat "${ORCH_PID}")"
  if kill -0 "${pid}" 2>/dev/null; then
    echo "[teardown] SIGTERM orchestrator pid=${pid}"
    kill "${pid}" 2>/dev/null || true
    # Give it 10s to flush + close DB sessions before SIGKILL.
    for i in $(seq 1 10); do
      if ! kill -0 "${pid}" 2>/dev/null; then
        break
      fi
      sleep 1
    done
    if kill -0 "${pid}" 2>/dev/null; then
      echo "[teardown] orchestrator still alive after 10s; SIGKILL"
      kill -9 "${pid}" 2>/dev/null || true
    fi
  fi
  rm -f "${ORCH_PID}"
fi

# Drop the descriptor + sink so the next run starts clean.
rm -f "${DESCRIPTOR_PATH}" "${SINK_PATH}"
echo "[teardown] done"
exit 0
