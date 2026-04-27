#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# tag-version-match.sh — gate 10: tag matches manifest version.
#
# Reads the CI tag (CI_COMMIT_TAG in GitLab, GITHUB_REF_NAME in GHA)
# and confirms the version embedded in the tag matches the version
# declared in the package manifest.
#
# Tag formats per package type:
#   - Node:   donations-embed-vX.Y.Z, donations-embed-react-vX.Y.Z,
#             donations-embed-node-vX.Y.Z
#   - Python: donations-embed-vX.Y.Z
#   - Go:     donations-embed/vX.Y.Z   (slash, not hyphen — Go's
#             nested-module convention)
#
# The script auto-detects the prefix from the package directory name
# and the package type. If $TAG_VERSION_MATCH_PREFIX is set in the
# environment, it overrides the auto-detection (useful for non-default
# tag schemes).
#
# Why this matters: a publisher who forgets to bump the manifest before
# tagging would publish an artifact whose internal version doesn't
# match what consumers reference (e.g. tag = vX.Y.Z but package.json
# says X.Y.Z-1). This gate catches the slip BEFORE the publish lands.
# ---------------------------------------------------------------------------
set -euo pipefail

PACKAGE_DIR="${1:?package_dir required}"
PACKAGE_TYPE="${2:?package_type required}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG_PATH="${REPO_ROOT}/${PACKAGE_DIR}"

# Resolve the tag from whichever CI environment we're in.
TAG="${CI_COMMIT_TAG:-${GITHUB_REF_NAME:-}}"
if [[ -z "${TAG}" ]]; then
  echo "tag-version-match: no CI_COMMIT_TAG / GITHUB_REF_NAME set; skipping (assumed local invocation)"
  echo "tag-version-match: PASS (no-op)"
  exit 0
fi

echo "tag-version-match: package=${PACKAGE_DIR} type=${PACKAGE_TYPE} tag=${TAG}"

# Determine the tag prefix and separator.
# TAG_VERSION_MATCH_PREFIX overrides the default prefix (the package
# directory name). TAG_VERSION_MATCH_SEPARATOR overrides the default
# separator. The donations public-mirror layout uses `node/<pkg>/v`
# and `python/<pkg>/v` style tags rather than the legacy `<pkg>-v`
# style — that case is handled by setting both env vars from CI.
PREFIX_OVERRIDE="${TAG_VERSION_MATCH_PREFIX:-}"
SEPARATOR_OVERRIDE="${TAG_VERSION_MATCH_SEPARATOR:-}"
case "${PACKAGE_TYPE}" in
  node|python)
    SEPARATOR="-v"
    DEFAULT_PREFIX="${PACKAGE_DIR}"
    ;;
  go)
    SEPARATOR="/v"
    DEFAULT_PREFIX="${PACKAGE_DIR}"
    ;;
  *)
    echo "ERROR: tag-version-match does not understand package type '${PACKAGE_TYPE}'" >&2
    exit 170
    ;;
esac
PREFIX="${PREFIX_OVERRIDE:-${DEFAULT_PREFIX}}"
SEPARATOR="${SEPARATOR_OVERRIDE:-${SEPARATOR}}"

# Strip the prefix + separator to get the bare version.
EXPECTED_TAG_PREFIX="${PREFIX}${SEPARATOR}"
if [[ "${TAG}" != "${EXPECTED_TAG_PREFIX}"* ]]; then
  echo "ERROR: tag '${TAG}' does not start with expected prefix '${EXPECTED_TAG_PREFIX}'" >&2
  exit 171
fi
TAG_VERSION="${TAG#${EXPECTED_TAG_PREFIX}}"

# Read the version from the manifest.
case "${PACKAGE_TYPE}" in
  node)
    MANIFEST="${PKG_PATH}/package.json"
    PKG_VERSION="$(node -p "require('${MANIFEST}').version")"
    ;;
  python)
    MANIFEST="${PKG_PATH}/pyproject.toml"
    PKG_VERSION="$(python3 -c "
import tomllib
with open('${MANIFEST}', 'rb') as f:
    print(tomllib.load(f)['project']['version'])
")"
    ;;
  go)
    # Go modules don't carry a version number inside go.mod (the
    # version IS the tag). The match is "did the tag's directory match
    # the module's path's last segment?". We've already validated the
    # tag prefix above; here we additionally confirm the module path
    # ends in the package dir name, the same check the existing GHA
    # workflow does.
    MANIFEST="${PKG_PATH}/go.mod"
    MODULE_PATH="$(awk '/^module /{print $2; exit}' "${MANIFEST}")"
    if [[ -z "${MODULE_PATH}" ]]; then
      echo "ERROR: cannot read module path from ${MANIFEST}" >&2
      exit 172
    fi
    if [[ "${MODULE_PATH}" != *"${PREFIX}" ]]; then
      echo "ERROR: go.mod module path '${MODULE_PATH}' does not end with tag prefix '${PREFIX}'" >&2
      exit 173
    fi
    # For Go, the tag version IS the manifest version — there's nothing
    # to cross-check beyond what we just did.
    echo "tag-version-match: go module '${MODULE_PATH}' OK against tag '${TAG}'"
    echo "tag-version-match: PASS"
    exit 0
    ;;
esac

echo "tag-version-match: tag_version=${TAG_VERSION} manifest_version=${PKG_VERSION}"

if [[ "${TAG_VERSION}" != "${PKG_VERSION}" ]]; then
  echo "ERROR: tag version (${TAG_VERSION}) does not match manifest version (${PKG_VERSION})" >&2
  echo "       Bump the manifest to ${TAG_VERSION} and re-tag, OR delete the bad tag and" >&2
  echo "       re-tag with ${PREFIX}${SEPARATOR}${PKG_VERSION}." >&2
  exit 174
fi

echo "tag-version-match: PASS"
