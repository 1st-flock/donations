#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# bump-version-from-tag.sh — write a release version into every manifest.
#
# Usage:
#   scripts/bump-version-from-tag.sh <semver>
#
# <semver> is the bare version (no leading `v`), e.g. `1.1.2` or
# `1.2.0-rc.1`.
#
# Writes the version into:
#   - node/donations-sdk/package.json
#   - node/donations-sdk-node/package.json
#   - node/donations-sdk-react/package.json
#   - python/donations-embed/pyproject.toml
#
# (The node directories were renamed donations-embed* → donations-sdk*
# in c2052df; the python package kept the original donations-embed name.
# This script tracks the on-disk layout, not the npm package names.)
#
# Go SDK has no manifest version (the tag IS the version) — no-op.
#
# This script is the single source of truth for "what version do we
# write into a release artifact". Both the publish-time CI bump and
# the optional local pre-tag bump call into here, so the bump logic is
# never duplicated. Idempotent — re-running with the same version is
# a no-op.
# ---------------------------------------------------------------------------
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <semver>" >&2
  echo "  e.g. $0 1.1.2" >&2
  exit 64
fi

VERSION="$1"

# Validate the semver shape — same regex as ci/gates/tag-version-match.sh
# applies to the tag. Reject anything that wouldn't be a valid release.
if [[ ! "${VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.-]+)?$ ]]; then
  echo "ERROR: '${VERSION}' does not match the release semver shape" >&2
  echo "       Expected e.g. '1.0.0', '1.2.3-rc.1', '0.5.0-alpha.1'." >&2
  exit 65
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

bump_npm() {
  local manifest="$1"
  local current
  current="$(grep -E '^\s*"version"' "${manifest}" | head -1 | sed -E 's/.*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/')"
  if [[ "${current}" == "${VERSION}" ]]; then
    echo "  ${manifest}: already ${VERSION} — skip"
    return
  fi
  # Surgical replace — preserves whatever quote / indent style the file
  # already uses (tabs vs spaces, single vs double, etc.). Anchored to
  # the version key so other "1.1.0" hits inside the file (e.g. a
  # peerDependency range) are left alone.
  sed -i.bak -E "s/(\"version\"[[:space:]]*:[[:space:]]*\")[^\"]+(\")/\1${VERSION}\2/" "${manifest}"
  rm -f "${manifest}.bak"
  echo "  ${manifest}: ${current} -> ${VERSION}"
}

bump_pyproject() {
  local manifest="$1"
  local current
  current="$(grep -E '^version[[:space:]]*=' "${manifest}" | head -1 | sed -E 's/^version[[:space:]]*=[[:space:]]*"([^"]+)".*/\1/')"
  if [[ "${current}" == "${VERSION}" ]]; then
    echo "  ${manifest}: already ${VERSION} — skip"
    return
  fi
  sed -i.bak -E "s/^(version[[:space:]]*=[[:space:]]*\")[^\"]+(\")/\1${VERSION}\2/" "${manifest}"
  rm -f "${manifest}.bak"
  echo "  ${manifest}: ${current} -> ${VERSION}"
}

echo "bump-version-from-tag: writing version=${VERSION} into every manifest"

bump_npm "${REPO_ROOT}/node/donations-sdk/package.json"
bump_npm "${REPO_ROOT}/node/donations-sdk-node/package.json"
bump_npm "${REPO_ROOT}/node/donations-sdk-react/package.json"
bump_pyproject "${REPO_ROOT}/python/donations-embed/pyproject.toml"

echo "bump-version-from-tag: done"
