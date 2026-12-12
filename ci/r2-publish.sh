#!/usr/bin/env bash
# publish:r2:donations-sdk: stages, hashes and uploads the bundle, its map,
# the SRI manifest and the SBOM for CI_COMMIT_TAG to the donations-sdk-cdn
# bucket, then promotes the major alias (latest/v<MAJOR>.txt) LAST.
#
# Run from the repository root after `pnpm build && pnpm sri && pnpm sbom` in
# node/donations-sdk, with wrangler on PATH and CLOUDFLARE_API_TOKEN,
# CLOUDFLARE_ACCOUNT_ID, CI_COMMIT_TAG, R2_BUCKET and R2_KEY_PREFIX set.
# Moved verbatim out of .gitlab-ci.yml so the GitHub workflow runs the same
# script.
: "${CI_COMMIT_TAG:?CI_COMMIT_TAG is required}"
: "${R2_BUCKET:?R2_BUCKET is required}"
: "${R2_KEY_PREFIX:?R2_KEY_PREFIX is required}"
# pipefail: the uploads below pipe wrangler into tee, and without it a failed
# upload exited 0 and the major alias was promoted anyway.
set -eo pipefail
# Strip the leading `v` from the tag (e.g. v1.2.3 → 1.2.3). The R2
# key shape is `donations-sdk/v<VERSION>/...`, so we re-add the
# `v` prefix when building keys; carrying around just the bare
# version makes the substitution explicit.
VERSION="${CI_COMMIT_TAG#v}"
echo "[publish:r2] version: ${VERSION}"

# Stage the upload objects with the customer-visible filenames the
# Worker (infrastructure/src/workers/donations-sdk-router) actually reads:
# KEY_PREFIX="donations-embed", bundle filename "donations-embed.js",
# SRI/SBOM under the "sri/" and "sbom/" subpaths. tsup emits
# `index.iife.global.js`; we copy (don't rename) to the Worker's name so
# the original artifact stays in place for any downstream consumer.
MAJOR="${VERSION%%.*}"
mkdir -p ci-artifacts/r2-upload
cp node/donations-sdk/dist/index.iife.global.js          ci-artifacts/r2-upload/donations-embed.js
cp node/donations-sdk/dist/index.iife.global.js.map      ci-artifacts/r2-upload/donations-embed.js.map
cp node/donations-sdk/dist/sri.json                      "ci-artifacts/r2-upload/sri-v${VERSION}.json"
cp node/donations-sdk/dist/sbom.json                     "ci-artifacts/r2-upload/sbom-v${VERSION}.json"
# Major-alias pointer the Worker resolves for `/v${MAJOR}.js` — plain
# semver-core text (validated by the router). Written LAST, after the
# versioned bundle is uploaded, so the alias never points at a missing key.
printf '%s' "${VERSION}" > "ci-artifacts/r2-upload/latest-v${MAJOR}.txt"

# Hash every staged object so the upload log records what we
# *intended* to send. The bundle hash also appears in dist/sri.json,
# but logging it at the upload boundary keeps the audit trail
# trivially diffable against post-upload checks.
for f in ci-artifacts/r2-upload/*; do
  echo "[publish:r2] sha256($(basename "${f}")) = $(sha256sum "${f}" | awk '{print $1}')"
done

# Verify the token can authenticate. Whoami exits non-zero if the
# token is rejected, which fails the job before we waste any time
# streaming bundle bytes upstream.
wrangler whoami || { echo "[publish:r2] CLOUDFLARE_API_TOKEN failed authentication" >&2; exit 82; }

upload_object() {
  local local_file="$1"
  local r2_key="$2"
  local content_type="$3"
  echo "[publish:r2] uploading: ${R2_BUCKET}/${r2_key}"
  echo "[publish:r2]   content-type: ${content_type}"
  echo "[publish:r2]   local-file:   ${local_file}"
  wrangler r2 object put "${R2_BUCKET}/${r2_key}" \
    --file="${local_file}" \
    --content-type="${content_type}" 2>&1 | tee "/tmp/r2-upload-$(basename "${r2_key}").log"
  # Pull the ETag wrangler prints on success and surface it in our
  # own log line. wrangler's exact output format isn't versioned;
  # if the regex misses we still log success but flag the missing
  # ETag rather than failing the job.
  local etag
  etag="$(grep -oE 'etag[:=]?[[:space:]]*"?[a-f0-9]{32}"?' "/tmp/r2-upload-$(basename "${r2_key}").log" | head -n1 || true)"
  echo "[publish:r2]   stored — ${etag:-etag-not-parsed}"
}
upload_object "ci-artifacts/r2-upload/donations-embed.js"     "${R2_KEY_PREFIX}/v${VERSION}/donations-embed.js"     "application/javascript; charset=utf-8"
upload_object "ci-artifacts/r2-upload/donations-embed.js.map" "${R2_KEY_PREFIX}/v${VERSION}/donations-embed.js.map" "application/json; charset=utf-8"
upload_object "ci-artifacts/r2-upload/sri-v${VERSION}.json"    "${R2_KEY_PREFIX}/sri/v${VERSION}.json"               "application/json; charset=utf-8"
upload_object "ci-artifacts/r2-upload/sbom-v${VERSION}.json"   "${R2_KEY_PREFIX}/sbom/v${VERSION}.json"              "application/json; charset=utf-8"
# Promote the major alias LAST — only after the versioned bundle above is
# committed to R2 — so `/v${MAJOR}.js` can never resolve to a missing key.
upload_object "ci-artifacts/r2-upload/latest-v${MAJOR}.txt"   "${R2_KEY_PREFIX}/latest/v${MAJOR}.txt"               "text/plain; charset=utf-8"

# Final summary line — easier to grep than scrolling the ETags.
echo "[publish:r2] PUBLISHED bundle+map+sri+sbom under ${R2_BUCKET}/${R2_KEY_PREFIX}/v${VERSION}/ and promoted alias ${R2_KEY_PREFIX}/latest/v${MAJOR}.txt -> ${VERSION}"
