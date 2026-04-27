#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# path-leak-scan.sh — gate 3: filesystem-path leak detection.
#
# Scans the package's shipped artifacts (dist/, README.md, LICENSE, source
# files when the package ships sources) for absolute filesystem paths that
# would betray dev-machine identities or directory layout. Common leaks:
#
#   /Users/<dev>/...    ← macOS dev machine
#   /home/<user>/...    ← Linux dev machine
#   /root/...           ← Linux build container
#   /private/...        ← macOS firmlink target (frequently in source maps)
#
# Source maps are notorious for leaking these paths because tsup/esbuild
# bake the absolute path of every source file into the `sources` array.
# Set `sourceRoot` or use the relative-path option to strip them — the
# fix lives in tsup.config.ts; this gate ensures we don't regress.
# ---------------------------------------------------------------------------
set -euo pipefail

PACKAGE_DIR="${1:?package_dir required}"
PACKAGE_TYPE="${2:?package_type required}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG_PATH="${REPO_ROOT}/${PACKAGE_DIR}"

echo "path-leak-scan: package=${PACKAGE_DIR} type=${PACKAGE_TYPE}"

# Build the list of files to scan based on package type. We only scan
# files that ACTUALLY SHIP — node_modules / .venv / build caches are
# explicitly excluded because (a) they're not in the published tarball
# and (b) they contain millions of legitimate path strings.
SCAN_FILES=()

# Always: README, LICENSE.
[[ -f "${PKG_PATH}/README.md" ]] && SCAN_FILES+=("${PKG_PATH}/README.md")
[[ -f "${PKG_PATH}/LICENSE"   ]] && SCAN_FILES+=("${PKG_PATH}/LICENSE")

case "${PACKAGE_TYPE}" in
  node)
    # dist/ contains the compiled bundle + source maps; both must be
    # path-leak-free because npm ships dist/ in the tarball.
    if [[ -d "${PKG_PATH}/dist" ]]; then
      while IFS= read -r -d '' f; do
        SCAN_FILES+=("${f}")
      done < <(find "${PKG_PATH}/dist" -type f \( -name '*.js' -o -name '*.cjs' -o -name '*.mjs' -o -name '*.map' -o -name '*.d.ts' -o -name '*.d.cts' -o -name '*.d.mts' -o -name '*.css' \) -print0)
    fi
    [[ -f "${PKG_PATH}/package.json" ]] && SCAN_FILES+=("${PKG_PATH}/package.json")
    ;;
  python)
    # The Python package ships sources from src/, plus optionally a
    # built wheel + sdist in dist/. Scan both.
    if [[ -d "${PKG_PATH}/src" ]]; then
      while IFS= read -r -d '' f; do
        SCAN_FILES+=("${f}")
      done < <(find "${PKG_PATH}/src" -type f -name '*.py' -print0)
    fi
    [[ -f "${PKG_PATH}/pyproject.toml" ]] && SCAN_FILES+=("${PKG_PATH}/pyproject.toml")
    # Note: we deliberately don't scan the wheel/sdist binary contents
    # here. Those are already produced from src/ which we DO scan, and
    # binary scanning would require unzipping.
    ;;
  go)
    # Go modules ship the source. Scan every .go file at the package root
    # (not internal/ test fixtures, but everything else).
    while IFS= read -r -d '' f; do
      SCAN_FILES+=("${f}")
    done < <(find "${PKG_PATH}" -type f -name '*.go' \
              -not -path "*/internal/testfixtures/*" \
              -not -path "*/vendor/*" \
              -print0)
    [[ -f "${PKG_PATH}/go.mod" ]] && SCAN_FILES+=("${PKG_PATH}/go.mod")
    ;;
esac

if [[ "${#SCAN_FILES[@]}" -eq 0 ]]; then
  echo "ERROR: nothing to scan for ${PACKAGE_DIR} (no dist/, src/, or .go files found)" >&2
  exit 100
fi

echo "path-leak-scan: scanning ${#SCAN_FILES[@]} files"

# Build the regex. We list each pattern with a brief reason so log
# readers know what triggered a hit.
#
# - /Users/<word>/   → macOS home dirs
# - /home/<word>/    → Linux home dirs
# - /root/           → root container
# - /private/var/folders/  → macOS tmp dirs
# - file:///         → file URIs (rarely legit in shipped code)
PATTERN='(/Users/[A-Za-z0-9._-]+/|/home/[A-Za-z0-9._-]+/|/root/|/private/var/folders/|^file:///)'

# We deliberately scan in two passes so we can give a clear error message:
# first detect any hit, then dump matching lines (truncated for readability).
HITS="$(grep -lE "${PATTERN}" "${SCAN_FILES[@]}" 2>/dev/null || true)"

if [[ -n "${HITS}" ]]; then
  echo "ERROR: filesystem path leak detected in the following shipped files:" >&2
  while IFS= read -r f; do
    echo "" >&2
    echo "  ${f}" >&2
    grep -nE "${PATTERN}" "${f}" 2>/dev/null | head -5 >&2 || true
  done <<< "${HITS}"
  echo "" >&2
  echo "Fix: configure your build tool to strip absolute paths from source maps" >&2
  echo "     (tsup: sourcemap with sourceRoot=''; esbuild: --sources-content=false)" >&2
  echo "     and remove any hardcoded /Users/, /home/, /root/ strings from source." >&2
  exit 101
fi

echo "path-leak-scan: no filesystem path leaks found"
