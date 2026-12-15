#!/usr/bin/env bash
# The CDN-publish dry run (test:r2-publish:dry-run): stages the four objects
# publish:r2 uploads, checks each is present and non-empty, and that the SRI
# manifest matches the bundle bytes. No credential, no upload.
#
# Run from the repository root after `pnpm build && pnpm sri && pnpm run sbom` in
# node/donations-sdk. Moved verbatim out of .gitlab-ci.yml so the GitHub
# workflow runs the same script.
set -e
VERSION="$(node -p "require('./node/donations-sdk/package.json').version")"
echo "[dry-run] manifest version: ${VERSION} (no tag pushed)"

# Stage the four upload candidates with the customer-visible names
# the Worker contract expects.
mkdir -p ci-artifacts/r2-upload-dry-run
cp node/donations-sdk/dist/index.iife.global.js          ci-artifacts/r2-upload-dry-run/donations-sdk.js
cp node/donations-sdk/dist/index.iife.global.js.map      ci-artifacts/r2-upload-dry-run/donations-sdk.js.map
cp node/donations-sdk/dist/sri.json                      "ci-artifacts/r2-upload-dry-run/sri-v${VERSION}.json"
cp node/donations-sdk/dist/sbom.json                     "ci-artifacts/r2-upload-dry-run/sbom-v${VERSION}.json"

assert_uploadable() {
  local f="$1"
  if [ ! -f "${f}" ]; then
    echo "[dry-run] ERROR: ${f} not present" >&2
    return 90
  fi
  local size
  size="$(stat -c%s "${f}" 2>/dev/null || stat -f%z "${f}")"
  if [ "${size}" -le 0 ]; then
    echo "[dry-run] ERROR: ${f} is empty (size=${size})" >&2
    return 91
  fi
  local sha
  sha="$(sha256sum "${f}" | awk '{print $1}')"
  echo "[dry-run] OK    sha256=${sha}  size=${size}  ${f}"
}
assert_uploadable "ci-artifacts/r2-upload-dry-run/donations-sdk.js"
assert_uploadable "ci-artifacts/r2-upload-dry-run/donations-sdk.js.map"
assert_uploadable "ci-artifacts/r2-upload-dry-run/sri-v${VERSION}.json"
assert_uploadable "ci-artifacts/r2-upload-dry-run/sbom-v${VERSION}.json"

# Cross-check: the SRI manifest's recorded sha-384 must match a fresh
# hash of the bundle bytes. This is what `sri-verify` does in the
# security stage; we mirror it here so a broken SRI generation gets
# caught on the MR rather than after a tag push.
EXPECTED="$(node -p "JSON.parse(require('fs').readFileSync('node/donations-sdk/dist/sri.json','utf8')).integrity")"
ACTUAL="sha384-$(openssl dgst -sha384 -binary node/donations-sdk/dist/index.iife.global.js | openssl base64 -A)"
if [ "${EXPECTED}" != "${ACTUAL}" ]; then
  echo "[dry-run] ERROR: SRI manifest does not match bundle bytes" >&2
  echo "  expected: ${EXPECTED}" >&2
  echo "  actual:   ${ACTUAL}" >&2
  exit 92
fi
echo "[dry-run] OK    SRI manifest matches bundle bytes"

# Print what WOULD be uploaded so a reviewer can eyeball the keys.
echo "[dry-run] would upload to bucket=donations-sdk-cdn under prefix=donations-sdk/"
echo "[dry-run]   donations-sdk/v${VERSION}/donations-sdk.js"
echo "[dry-run]   donations-sdk/v${VERSION}/donations-sdk.js.map"
echo "[dry-run]   donations-sdk/sri/v${VERSION}.json"
echo "[dry-run]   donations-sdk/sbom/v${VERSION}.json"
echo "[dry-run] (alias /v<MAJOR>.txt is intentionally NOT touched — manual promote)"
