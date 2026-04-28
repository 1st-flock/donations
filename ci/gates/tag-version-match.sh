#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# tag-version-match.sh — gate 10: tag matches manifest version.
#
# Reads the CI tag (CI_COMMIT_TAG in GitLab, GITHUB_REF_NAME in GHA)
# and confirms the version embedded in the tag matches the version
# declared in the package manifest.
#
# As of the single-pipeline-per-release model, there is exactly ONE
# tag format for a release: `vX.Y.Z` (with optional pre-release
# suffix `-alpha.1`, `-rc.2`, etc.). The tag fires a single pipeline
# that publishes ALL packages in lockstep.
#
# Per package type:
#   - Node:   strip leading `v` and exact-match against
#             `package.json.version` for the package being checked.
#   - Python: strip leading `v` and exact-match against
#             `pyproject.toml.[project] version`.
#   - Go:     no manifest version (the tag IS the version). No-op.
#
# Why this matters: a publisher who forgets to bump the manifest before
# tagging would publish an artifact whose internal version doesn't
# match what consumers reference (e.g. tag = vX.Y.Z but package.json
# says X.Y.Z-1). This gate catches the slip BEFORE the publish lands.
# Because every package publishes off the SAME tag, all manifests must
# be in lockstep — this gate enforces that for each package
# independently.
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

# Validate the tag conforms to the single-pipeline release shape:
# `vX.Y.Z` or `vX.Y.Z-<prerelease>`. If it doesn't, fail loudly — this
# gate should never see a non-release tag (the security:* job rules
# already filter), but defense in depth.
if [[ ! "${TAG}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.-]+)?$ ]]; then
  echo "ERROR: tag '${TAG}' does not match the release tag shape '^v[0-9]+\.[0-9]+\.[0-9]+(-...)?\$'" >&2
  echo "       Expected e.g. 'v1.0.0', 'v1.2.3-rc.1'." >&2
  exit 171
fi

# Strip the leading `v` to get the bare version string.
TAG_VERSION="${TAG#v}"

case "${PACKAGE_TYPE}" in
  node)
    MANIFEST="${PKG_PATH}/package.json"
    if [[ ! -f "${MANIFEST}" ]]; then
      echo "ERROR: cannot read manifest at ${MANIFEST}" >&2
      exit 172
    fi
    PKG_VERSION="$(node -p "require('${MANIFEST}').version")"
    ;;
  python)
    MANIFEST="${PKG_PATH}/pyproject.toml"
    if [[ ! -f "${MANIFEST}" ]]; then
      echo "ERROR: cannot read manifest at ${MANIFEST}" >&2
      exit 172
    fi
    PKG_VERSION="$(python3 -c "
import tomllib
with open('${MANIFEST}', 'rb') as f:
    print(tomllib.load(f)['project']['version'])
")"
    ;;
  go)
    # Go modules don't carry a version number inside go.mod (the
    # version IS the tag). The tag-version-match check is a no-op for
    # Go: the upstream `go/donations-embed/vX.Y.Z` proxy.golang.org
    # subpath tag is created by the `publish:go-tag` postpublish job,
    # not by the operator, so there's nothing for an operator to
    # forget to bump. The bare tag shape was already validated above.
    MANIFEST="${PKG_PATH}/go.mod"
    if [[ ! -f "${MANIFEST}" ]]; then
      echo "ERROR: cannot read go.mod at ${MANIFEST}" >&2
      exit 172
    fi
    MODULE_PATH="$(awk '/^module /{print $2; exit}' "${MANIFEST}")"
    if [[ -z "${MODULE_PATH}" ]]; then
      echo "ERROR: cannot read module path from ${MANIFEST}" >&2
      exit 173
    fi
    echo "tag-version-match: go module '${MODULE_PATH}' OK against tag '${TAG}' (no manifest version to cross-check)"
    echo "tag-version-match: PASS"
    exit 0
    ;;
  *)
    echo "ERROR: tag-version-match does not understand package type '${PACKAGE_TYPE}'" >&2
    exit 170
    ;;
esac

echo "tag-version-match: tag_version=${TAG_VERSION} manifest_version=${PKG_VERSION}"

if [[ "${TAG_VERSION}" != "${PKG_VERSION}" ]]; then
  echo "ERROR: tag version (${TAG_VERSION}) does not match manifest version (${PKG_VERSION})" >&2
  echo "       Bump the manifest in ${MANIFEST} to ${TAG_VERSION} and re-tag," >&2
  echo "       OR delete the bad tag and re-tag with v${PKG_VERSION}." >&2
  echo "       NOTE: under the single-pipeline-per-release model, ALL package" >&2
  echo "       manifests must be in lockstep with the release tag." >&2
  exit 174
fi

echo "tag-version-match: PASS"
