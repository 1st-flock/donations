#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# sri-verify.sh — gate 7: Subresource Integrity hash verification.
#
# Only runs for the @1st-flock/donations-embed browser package — that's
# the only package in the suite that ships an IIFE bundle loaded
# directly via <script integrity="sha384-…"> from a CDN.
#
# Re-computes the SHA-384 hash of dist/index.iife.global.js and compares
# it to the value baked into dist/sri.json. A mismatch indicates either:
#   - The bundle was rebuilt without re-running `pnpm sri`.
#   - dist/index.iife.global.js was mutated post-publish-prep.
#
# A wrong SRI manifest would cause every customer's <script> tag to be
# blocked by the browser as integrity-violation. This gate makes sure
# the manifest matches the bundle bytes that will actually be served.
#
# For non-browser-embed packages this gate exits 0 with a no-op message.
# ---------------------------------------------------------------------------
set -euo pipefail

PACKAGE_DIR="${1:?package_dir required}"
PACKAGE_TYPE="${2:?package_type required}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG_PATH="${REPO_ROOT}/${PACKAGE_DIR}"

echo "sri-verify: package=${PACKAGE_DIR} type=${PACKAGE_TYPE}"

# Only the donations-embed browser package ships an SRI manifest. We
# detect that by the presence of dist/sri.json (an opt-in convention,
# not a hard requirement). Skip with a clear message otherwise.
SRI_MANIFEST="${PKG_PATH}/dist/sri.json"
BUNDLE="${PKG_PATH}/dist/index.iife.global.js"

if [[ ! -f "${SRI_MANIFEST}" ]]; then
  echo "sri-verify: ${PACKAGE_DIR}/dist/sri.json not present — package does not ship SRI manifest, skipping"
  exit 0
fi

if [[ ! -f "${BUNDLE}" ]]; then
  echo "ERROR: SRI manifest exists but bundle ${BUNDLE} missing" >&2
  exit 140
fi

# Read the expected integrity value from the manifest.
EXPECTED="$(node -p "JSON.parse(require('fs').readFileSync('${SRI_MANIFEST}','utf8')).integrity" 2>/dev/null || echo "")"
if [[ -z "${EXPECTED}" ]]; then
  echo "ERROR: ${SRI_MANIFEST} has no .integrity field" >&2
  exit 141
fi

# Re-hash the bundle with sha384 + base64.
ACTUAL="sha384-$(openssl dgst -sha384 -binary "${BUNDLE}" | openssl base64 -A)"

echo "sri-verify: expected=${EXPECTED}"
echo "sri-verify: actual  =${ACTUAL}"

if [[ "${EXPECTED}" != "${ACTUAL}" ]]; then
  echo "ERROR: SRI manifest does not match bundle bytes" >&2
  echo "       expected: ${EXPECTED}" >&2
  echo "       actual:   ${ACTUAL}" >&2
  echo "" >&2
  echo "Fix: re-run 'pnpm sri' to regenerate dist/sri.json from the" >&2
  echo "     current bundle, then re-tag." >&2
  exit 142
fi

# Also verify the manifest's algorithm + size fields agree with reality.
ALGO="$(node -p "JSON.parse(require('fs').readFileSync('${SRI_MANIFEST}','utf8')).algorithm")"
if [[ "${ALGO}" != "sha384" ]]; then
  echo "ERROR: SRI manifest algorithm='${ALGO}' but only sha384 is supported by spec" >&2
  exit 143
fi

SIZE_REPORTED="$(node -p "JSON.parse(require('fs').readFileSync('${SRI_MANIFEST}','utf8')).size_bytes")"
SIZE_ACTUAL="$(stat -f%z "${BUNDLE}" 2>/dev/null || stat -c%s "${BUNDLE}")"
if [[ "${SIZE_REPORTED}" != "${SIZE_ACTUAL}" ]]; then
  echo "ERROR: SRI manifest size_bytes=${SIZE_REPORTED} but bundle is ${SIZE_ACTUAL} bytes" >&2
  exit 144
fi

echo "sri-verify: PASS (sha384 ${EXPECTED}, ${SIZE_ACTUAL} bytes)"
