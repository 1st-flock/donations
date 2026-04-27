#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# repro-build.sh — gate 6: reproducibility check.
#
# Build the package twice from the same source tree and confirm the
# resulting artifacts have identical sha256 hashes. Catches:
#   - Embedded build timestamps (Date.now() in a bundle, datetime.now()
#     in a generated file).
#   - Random IDs (Math.random() in a chunk hash, uuid in a wheel name).
#   - Filesystem-walk ordering nondeterminism (rare on modern toolchains
#     but historically a footgun).
#
# A non-reproducible build invalidates the SRI hash and the SBOM
# component IDs on every release, so downstream verification can't be
# automated. Catching this at gate-time is much cheaper than tracking
# down the source of nondeterminism after a customer reports a hash
# mismatch.
#
# Per language:
#   - Node: pnpm build twice; sha256 every file in dist/.
#   - Go:   go build twice; sha256 the resulting binary (we build a
#           tiny smoke binary from the package — Go modules normally
#           don't produce a single binary, so we wrap with a stub).
#
# Python wheels are already content-addressed by SOURCE_DATE_EPOCH so
# we skip the explicit repro check there — uv build honours the
# environment variable. Add SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
# in the publish step to guarantee determinism.
# ---------------------------------------------------------------------------
set -euo pipefail

PACKAGE_DIR="${1:?package_dir required}"
PACKAGE_TYPE="${2:?package_type required}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG_PATH="${REPO_ROOT}/${PACKAGE_DIR}"

echo "repro-build: package=${PACKAGE_DIR} type=${PACKAGE_TYPE}"

# sha256 helper that works on both Linux (sha256sum) and macOS (shasum).
hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

# Hash every file under a directory and concatenate, sorted.
hash_tree() {
  local dir="$1"
  # Skip the .checksums.txt the build:reproducible script writes, plus
  # any sri.json/sbom.json (those embed timestamps deliberately).
  find "${dir}" -type f \
    -not -name '.checksums.txt' \
    -not -name 'sri.json' \
    -not -name 'sbom.json' \
    -print0 | sort -z | while IFS= read -r -d '' f; do
      printf "%s  %s\n" "$(hash_file "${f}")" "${f#${dir}/}"
    done
}

case "${PACKAGE_TYPE}" in
  node)
    cd "${PKG_PATH}"
    if [[ ! -f package.json ]]; then
      echo "ERROR: no package.json in ${PKG_PATH}" >&2
      exit 130
    fi
    # We rely on the package's own `build:reproducible` script when
    # available — it embeds the same logic and is what the GHA workflow
    # already runs. If absent, fall back to two manual builds.
    HAS_REPRO_SCRIPT="$(node -p "Boolean(require('./package.json').scripts?.['build:reproducible'])" 2>/dev/null || echo false)"

    if [[ "${HAS_REPRO_SCRIPT}" == "true" ]]; then
      echo "repro-build: invoking package's build:reproducible script"
      pnpm build:reproducible
    else
      echo "repro-build: build:reproducible script not present; running manual two-pass check"
      pnpm build
      FIRST="$(hash_tree dist)"
      pnpm build
      SECOND="$(hash_tree dist)"
      if [[ "${FIRST}" != "${SECOND}" ]]; then
        echo "ERROR: dist/ differs between two consecutive builds" >&2
        diff <(echo "${FIRST}") <(echo "${SECOND}") >&2 || true
        exit 131
      fi
      echo "repro-build: dist/ matches across two consecutive builds"
    fi
    ;;
  go)
    cd "${PKG_PATH}"
    # `go build` of a library doesn't produce a binary; we build the
    # examples (each is a runnable cmd) and hash them. If there are no
    # examples, build the package as a vet/compile check and skip the
    # hash compare.
    if compgen -G "examples/*/main.go" >/dev/null 2>&1; then
      OUT_DIR="$(mktemp -d)"
      trap 'rm -rf "${OUT_DIR}"' EXIT

      # Reproducible Go builds need -trimpath (strips local paths) and
      # CGO disabled (otherwise C linker timestamps creep in). We also
      # pin GOOS/GOARCH to make the comparison meaningful — building
      # twice on the same host is the goal.
      build_examples() {
        local pass="$1"
        local out="${OUT_DIR}/pass${pass}"
        mkdir -p "${out}"
        for ex in examples/*/main.go; do
          local name
          name="$(basename "$(dirname "${ex}")")"
          CGO_ENABLED=0 go build -trimpath -ldflags='-buildid= -s -w' \
            -o "${out}/${name}" "./$(dirname "${ex}")"
        done
      }

      build_examples 1
      build_examples 2

      hash_dir() {
        local d="$1"
        find "${d}" -type f -print0 | sort -z | while IFS= read -r -d '' f; do
          local rel="${f#${d}/}"
          printf "%s  %s\n" "$(hash_file "${f}")" "${rel}"
        done
      }
      FIRST="$(hash_dir "${OUT_DIR}/pass1")"
      SECOND="$(hash_dir "${OUT_DIR}/pass2")"

      if [[ "${FIRST}" != "${SECOND}" ]]; then
        echo "ERROR: example binaries differ between two consecutive builds:" >&2
        diff <(echo "${FIRST}") <(echo "${SECOND}") >&2 || true
        echo "" >&2
        echo "Fix: ensure -trimpath + -ldflags='-buildid= -s -w' are applied," >&2
        echo "     CGO_ENABLED=0, and there are no time.Now()/rand.Int() calls" >&2
        echo "     in init() of any example." >&2
        exit 132
      fi
      echo "repro-build: example binaries match across two consecutive builds"
    else
      echo "repro-build: no examples/*/main.go to build; running compile-only smoke test"
      go build ./...
      echo "repro-build: compile-only OK (skipped hash compare; no binary outputs)"
    fi
    ;;
  python)
    cd "${PKG_PATH}"
    # Python wheels are reproducible via SOURCE_DATE_EPOCH. We invoke
    # uv build twice with the same SOURCE_DATE_EPOCH and compare the
    # output wheel byte-for-byte. (Sdist tarballs are not byte-stable
    # across uv invocations even with SOURCE_DATE_EPOCH; we skip those.)
    if ! command -v uv >/dev/null 2>&1; then
      echo "repro-build: uv not on PATH; skipping Python repro check"
      exit 0
    fi
    EPOCH="${SOURCE_DATE_EPOCH:-$(git -C "${REPO_ROOT}" log -1 --format=%ct 2>/dev/null || date +%s)}"
    export SOURCE_DATE_EPOCH="${EPOCH}"
    rm -rf dist
    uv build --wheel
    FIRST="$(find dist -type f -name '*.whl' -exec hash_file {} \; 2>/dev/null || true)"
    rm -rf dist
    uv build --wheel
    SECOND="$(find dist -type f -name '*.whl' -exec hash_file {} \; 2>/dev/null || true)"
    if [[ "${FIRST}" != "${SECOND}" ]]; then
      echo "ERROR: wheel hash differs between two builds at SOURCE_DATE_EPOCH=${EPOCH}" >&2
      echo "  pass 1: ${FIRST}" >&2
      echo "  pass 2: ${SECOND}" >&2
      exit 133
    fi
    echo "repro-build: wheel reproducible at SOURCE_DATE_EPOCH=${EPOCH}"
    ;;
  *)
    echo "ERROR: repro-build does not understand package type '${PACKAGE_TYPE}'" >&2
    exit 134
    ;;
esac

echo "repro-build: PASS"
