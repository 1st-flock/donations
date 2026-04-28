#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# tarball-audit.sh — gate 9: verify the published tarball ships only the
# expected file set.
#
# Builds the package's would-be-published tarball (npm pack / uv build)
# WITHOUT publishing, then checks the contents against an allowlist.
#
# Allowed by default:
#   - dist/**            — built artifacts
#   - README.md          — package documentation
#   - LICENSE            — license file
#   - package.json (Node) / pyproject.toml (Python) / go.mod (Go)
#
# Disallowed (failures):
#   - .env*              — environment files (should never ship)
#   - node_modules/**    — would explode the tarball size
#   - src/**             — IF the package doesn't intentionally ship
#                          source. Currently only the React wrapper
#                          ships source for IDE jump-to-definition;
#                          everything else ships dist/ + types only.
#   - *.test.*, tests/** — test files don't belong in customer downloads
#   - .git, .github, .gitlab — VCS / CI metadata
#   - test fixtures with realistic data (PII risk)
#
# For Go, "tarball" is the git tag's commit content — not a real
# tarball. The gate verifies no .env / no node_modules / no test
# fixtures are present in the staged content, which is the equivalent
# pre-publish check.
# ---------------------------------------------------------------------------
set -euo pipefail

PACKAGE_DIR="${1:?package_dir required}"
PACKAGE_TYPE="${2:?package_type required}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG_PATH="${REPO_ROOT}/${PACKAGE_DIR}"

echo "tarball-audit: package=${PACKAGE_DIR} type=${PACKAGE_TYPE}"

case "${PACKAGE_TYPE}" in
  node)
    cd "${PKG_PATH}"
    if ! command -v npm >/dev/null 2>&1; then
      echo "ERROR: npm not on PATH for tarball audit" >&2
      exit 160
    fi
    # `npm pack --dry-run --json` prints the file list without writing
    # the tarball. Capture into a temp file (the JSON includes brace
    # characters that are awkward to interpolate into a heredoc), then
    # let Python read it directly.
    TMP_PACK="$(mktemp)"
    trap 'rm -f "${TMP_PACK}"' EXIT
    npm pack --dry-run --json > "${TMP_PACK}" 2>/dev/null
    if [[ ! -s "${TMP_PACK}" ]]; then
      echo "ERROR: npm pack --dry-run produced no output" >&2
      exit 161
    fi

    python3 - "${TMP_PACK}" <<'PY'
import json
import sys

with open(sys.argv[1], "r", encoding="utf-8") as f:
    data = json.load(f)
# npm pack --dry-run --json always returns a single-element array.
files = [f["path"] for f in data[0].get("files", [])]

# Allowlist patterns — match-by-prefix or match-by-suffix.
ALLOWED_PREFIX = ("dist/",)
ALLOWED_EXACT = {"README.md", "LICENSE", "package.json"}

# Disallowed patterns (any match = fail).
DISALLOWED_SUBSTR = (
    ".env",
    "node_modules/",
    ".git/",
    ".github/",
    ".gitlab-ci",
    "/tests/",
    "tests/",
    "test/",
    ".test.",
    ".spec.",
    "playwright-report",
    "test-results",
    "scripts/",  # build scripts shouldn't ship
    "codegen/",  # generated source shouldn't ship; only dist/ does
)

violations = []
unknown = []
for f in files:
    # Disallow first.
    if any(d in f for d in DISALLOWED_SUBSTR):
        violations.append(f)
        continue
    # Allow next.
    if f in ALLOWED_EXACT:
        continue
    if any(f.startswith(p) for p in ALLOWED_PREFIX):
        continue
    unknown.append(f)

if violations:
    print("tarball-audit: DISALLOWED files in tarball:", file=sys.stderr)
    for v in violations:
        print(f"  - {v}", file=sys.stderr)
    sys.exit(162)
if unknown:
    print("tarball-audit: UNKNOWN files in tarball (not in allowlist):", file=sys.stderr)
    for u in unknown:
        print(f"  - {u}", file=sys.stderr)
    print("", file=sys.stderr)
    print("If these are intentional, add them to ALLOWED_EXACT/ALLOWED_PREFIX in", file=sys.stderr)
    print("ci/gates/tarball-audit.sh after committee review.", file=sys.stderr)
    sys.exit(163)

print(f"tarball-audit: {len(files)} files, all in allowlist")
PY
    ;;

  python)
    cd "${PKG_PATH}"
    if ! command -v uv >/dev/null 2>&1; then
      echo "ERROR: uv not on PATH for tarball audit" >&2
      exit 164
    fi
    # uv build emits wheel + sdist. We unpack the wheel (it's a zip) and
    # walk its file list.
    rm -rf dist
    uv build --wheel >/dev/null
    WHL="$(find dist -name '*.whl' | head -1)"
    if [[ -z "${WHL}" ]]; then
      echo "ERROR: uv build produced no wheel" >&2
      exit 165
    fi
    # Use python's zipfile (no unzip dependency on alpine). Pass the
    # wheel path as argv to avoid interpolating into the heredoc body.
    python3 - "${WHL}" <<'PY'
import sys
import zipfile

whl = sys.argv[1]
with zipfile.ZipFile(whl) as z:
    files = [n for n in z.namelist() if not n.endswith("/")]

# Wheel layout: src/donations_embed/...  → installs as donations_embed/...
# Plus a metadata directory: onefirstflock_donations_embed-1.0.0.dist-info/
ALLOWED_PREFIX = ("donations_embed/",)
ALLOWED_DIST_INFO_SUFFIX = (
    ".dist-info/METADATA",
    ".dist-info/WHEEL",
    ".dist-info/RECORD",
    ".dist-info/LICENSE",
    ".dist-info/licenses/LICENSE",  # PEP 639 layout (hatchling, modern setuptools)
    ".dist-info/top_level.txt",
    ".dist-info/entry_points.txt",
)

DISALLOWED_SUBSTR = (
    ".env",
    "/__pycache__/",
    "tests/",
    "test/",
    # NOTE: `_test.py` is NOT in this list — it's a Go-style suffix that
    # also matches legitimate production modules (e.g.
    # `donations_embed/models/webhook_test.py`, the Pydantic model for
    # the `POST /v1/embed/webhooks/test` endpoint). Pytest test files
    # in this codebase use the `test_*.py` prefix convention and live
    # under `tests/` (outside src/), already caught by the patterns
    # above.
    ".pyc",
    ".git/",
    ".github/",
    ".gitlab-ci",
    "playwright-report",
    "test-results",
    "scripts/",
)

violations = []
unknown = []
for f in files:
    if any(d in f for d in DISALLOWED_SUBSTR):
        violations.append(f)
        continue
    if any(f.startswith(p) for p in ALLOWED_PREFIX):
        continue
    if any(f.endswith(s) for s in ALLOWED_DIST_INFO_SUFFIX):
        continue
    unknown.append(f)

if violations:
    print("tarball-audit: DISALLOWED files in wheel:", file=sys.stderr)
    for v in violations:
        print(f"  - {v}", file=sys.stderr)
    sys.exit(166)
if unknown:
    print("tarball-audit: UNKNOWN files in wheel (not in allowlist):", file=sys.stderr)
    for u in unknown:
        print(f"  - {u}", file=sys.stderr)
    sys.exit(167)

print(f"tarball-audit: {len(files)} files in wheel, all in allowlist")
PY
    ;;

  go)
    # Go modules don't have a tarball — proxy.golang.org packages the
    # subdirectory at the tag. Equivalent check: walk the package
    # directory and refuse anything that looks like a credential or
    # test fixture leaking into the published path.
    cd "${PKG_PATH}"
    DISALLOWED_PATTERNS=(
      ".env"
      "node_modules"
      "playwright-report"
      "test-results"
      ".envrc"
      "secrets"
    )
    FAIL=0
    for pat in "${DISALLOWED_PATTERNS[@]}"; do
      if find . -maxdepth 4 -name "${pat}*" -not -path "*/.git/*" 2>/dev/null | grep -q .; then
        echo "ERROR: disallowed file/dir matching '${pat}*' present in Go package directory" >&2
        find . -maxdepth 4 -name "${pat}*" -not -path "*/.git/*" 2>/dev/null >&2
        FAIL=1
      fi
    done
    if [[ "${FAIL}" -ne 0 ]]; then
      exit 168
    fi
    echo "tarball-audit: no .env / node_modules / secrets in Go package tree"
    ;;

  *)
    echo "ERROR: tarball-audit does not understand package type '${PACKAGE_TYPE}'" >&2
    exit 169
    ;;
esac

echo "tarball-audit: PASS"
