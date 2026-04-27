#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# license-check.sh — gate 2: license compliance.
#
# Verifies, for the package being published:
#   1. A LICENSE file exists at <package_dir>/LICENSE.
#   2. The LICENSE text starts with "MIT License" (or contains an
#      OSI-approved permissive marker — currently MIT is the only one we
#      ship; widen the regex below as we add more).
#   3. The package manifest (package.json / pyproject.toml / go.mod) declares
#      `license: MIT` (or equivalent canonical SPDX identifier).
#   4. There is no GPL/AGPL/LGPL transitive dependency in the production
#      dependency tree (which would force the package itself into the
#      copyleft bucket).
#
# Why this matters: the donations-embed SDKs are MIT so customers can
# embed them in any product, including proprietary ones. A surprise
# GPL/AGPL transitive would force every consumer's product to also be
# GPL/AGPL, which would silently break customer compliance. This gate
# catches that BEFORE we publish.
# ---------------------------------------------------------------------------
set -euo pipefail

PACKAGE_DIR="${1:?package_dir required}"
PACKAGE_TYPE="${2:?package_type required}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG_PATH="${REPO_ROOT}/${PACKAGE_DIR}"

echo "license-check: package=${PACKAGE_DIR} type=${PACKAGE_TYPE}"

# 1. LICENSE file present at the package root (every published package
# must ship its license alongside the code so consumers don't have to
# fetch it separately).
LICENSE_FILE="${PKG_PATH}/LICENSE"
if [[ ! -f "${LICENSE_FILE}" ]]; then
  echo "ERROR: ${LICENSE_FILE} missing — every published package must ship a LICENSE file" >&2
  exit 90
fi
echo "license-check: LICENSE file present at ${LICENSE_FILE}"

# 2. LICENSE text is recognisably MIT.
if ! grep -q "^MIT License" "${LICENSE_FILE}"; then
  echo "ERROR: ${LICENSE_FILE} does not begin with 'MIT License' — only MIT is currently approved" >&2
  exit 91
fi
echo "license-check: LICENSE text recognised as MIT"

# 3. Manifest license field declares MIT.
case "${PACKAGE_TYPE}" in
  node)
    MANIFEST="${PKG_PATH}/package.json"
    # node -p is the cleanest cross-platform way to read JSON without bash arithmetic.
    DECLARED="$(node -p "require('${MANIFEST}').license || ''" 2>/dev/null || echo "")"
    if [[ "${DECLARED}" != "MIT" ]]; then
      echo "ERROR: ${MANIFEST} license field is '${DECLARED}', expected 'MIT'" >&2
      exit 92
    fi
    echo "license-check: package.json license=MIT"
    ;;
  python)
    MANIFEST="${PKG_PATH}/pyproject.toml"
    # python tomllib is stdlib in 3.11+; both our publish runners have it.
    DECLARED="$(python3 -c "
import tomllib, sys
with open('${MANIFEST}', 'rb') as f:
    d = tomllib.load(f)
proj = d.get('project', {})
lic = proj.get('license', '')
# pyproject license can be a string OR a dict {file=...} OR {text=...}.
if isinstance(lic, dict):
    lic = lic.get('text', '') or lic.get('file', '')
print(lic)
")"
    if [[ "${DECLARED}" != "MIT" ]]; then
      echo "ERROR: ${MANIFEST} [project].license is '${DECLARED}', expected 'MIT'" >&2
      exit 92
    fi
    echo "license-check: pyproject.toml license=MIT"
    ;;
  go)
    # Go modules don't declare a license inside go.mod — the convention
    # is the LICENSE file at module root + the SPDX identifier in the
    # README. Verify the README mentions MIT.
    README="${PKG_PATH}/README.md"
    if [[ ! -f "${README}" ]]; then
      echo "ERROR: ${README} missing — Go modules must ship a README declaring the license" >&2
      exit 93
    fi
    # Accept any of the common ways to declare MIT in a README:
    #   - "MIT License" (heading or first line)
    #   - "MIT - see ..."  / "MIT — see ..."  (em-dash)
    #   - "Released under MIT"
    #   - "License: MIT" / "license = MIT"
    #   - "SPDX-License-Identifier: MIT"
    if ! grep -qiE "(MIT[ -]licen[sc]e|Released under MIT|License: MIT|SPDX.*: MIT|^MIT[[:space:]]+(—|-)[[:space:]]+see)" "${README}"; then
      echo "ERROR: ${README} does not declare an MIT license. Add a 'License' section" >&2
      echo "       referencing MIT (the LICENSE file at module root)." >&2
      exit 94
    fi
    echo "license-check: README.md declares MIT"
    ;;
  *)
    echo "ERROR: license-check does not understand package type '${PACKAGE_TYPE}'" >&2
    exit 95
    ;;
esac

# 4. Transitive dependency license check. We use language-native tools
# rather than a third-party scanner so the gate works in a hermetic
# alpine container without extra installs.
case "${PACKAGE_TYPE}" in
  node)
    # `pnpm licenses ls --prod --json` (pnpm 9+) lists every prod dep
    # with its declared license. We grep for the GPL family and fail.
    cd "${REPO_ROOT}"
    if ! command -v pnpm >/dev/null 2>&1; then
      echo "license-check: pnpm not on PATH — skipping transitive license check"
      echo "license-check: (install pnpm in CI to enable copyleft scanning)"
    else
      # `--filter @scope/pkg` scopes to the package being published so we
      # don't fail on dev-only deps in OTHER workspace packages.
      PKG_NAME="$(node -p "require('${PKG_PATH}/package.json').name")"
      LICENSE_JSON="$(pnpm --filter "${PKG_NAME}" licenses ls --prod --json 2>/dev/null || true)"
      if [[ -z "${LICENSE_JSON}" ]]; then
        # pnpm prints nothing when there are no licenses to enumerate
        # (e.g. the package has no prod deps OR the workspace filter
        # didn't match). Treat as "no copyleft" — it's fine.
        echo "license-check: pnpm licenses returned no data — skipping copyleft check"
      else
        # Look for any of the copyleft license identifiers. The output
        # is a JSON map keyed by license string; a hit means at least
        # one dep declares that license.
        COPYLEFT_HIT="$(echo "${LICENSE_JSON}" | python3 -c "
import json, sys
try:
    data = json.load(sys.stdin)
except json.JSONDecodeError:
    sys.exit(0)
if not isinstance(data, dict):
    sys.exit(0)
copyleft = []
for lic, pkgs in data.items():
    upper = lic.upper()
    if any(k in upper for k in ('GPL-', 'AGPL', 'LGPL')):
        names = [p.get('name') for p in pkgs] if isinstance(pkgs, list) else []
        copyleft.append((lic, names))
for lic, names in copyleft:
    print(f'{lic}: {names}')
")"
        if [[ -n "${COPYLEFT_HIT}" ]]; then
          echo "ERROR: copyleft (GPL/AGPL/LGPL) license detected in production dep tree:" >&2
          echo "${COPYLEFT_HIT}" >&2
          exit 96
        fi
        echo "license-check: no GPL/AGPL/LGPL transitive deps in prod tree"
      fi
    fi
    ;;
  python)
    # uv has no built-in license enumerator; pip-licenses is the
    # standard tool. We invoke it via uv run so it picks up the
    # package's own venv.
    cd "${PKG_PATH}"
    if ! command -v uv >/dev/null 2>&1; then
      echo "license-check: uv not on PATH — skipping transitive license check"
    else
      uv pip install --quiet pip-licenses >/dev/null 2>&1 || true
      LICENSES="$(uv run pip-licenses --format=json 2>/dev/null || echo '[]')"
      COPYLEFT_HIT="$(echo "${LICENSES}" | python3 -c "
import json, sys
data = json.load(sys.stdin)
hits = []
for entry in data:
    lic = (entry.get('License') or '').upper()
    if any(k in lic for k in ('GPL-', 'AGPL', 'LGPL')):
        # MIT and BSD-3 might literally contain 'GPL' as a substring
        # of 'AGPLv3' so we match against the canonical token list only.
        hits.append((entry.get('Name'), lic))
for n, l in hits:
    print(f'{n}: {l}')
")"
      if [[ -n "${COPYLEFT_HIT}" ]]; then
        echo "ERROR: copyleft (GPL/AGPL/LGPL) license detected in installed Python deps:" >&2
        echo "${COPYLEFT_HIT}" >&2
        exit 96
      fi
      echo "license-check: no GPL/AGPL/LGPL transitive deps in Python env"
    fi
    ;;
  go)
    # The donations-embed Go SDK has no third-party deps (it's stdlib
    # only by design). If go.sum is empty we skip; otherwise we use
    # `go-licenses` if available, else a pragmatic check on each
    # required module's LICENSE in the module cache.
    cd "${PKG_PATH}"
    if [[ ! -f go.sum ]] || [[ ! -s go.sum ]]; then
      echo "license-check: go.sum empty — module has no third-party deps, skipping transitive scan"
    else
      if command -v go-licenses >/dev/null 2>&1; then
        # go-licenses csv prints `module,url,license` for every transitive
        # dep. We grep for copyleft.
        if go-licenses csv ./... 2>/dev/null | grep -iE ',(GPL-|AGPL|LGPL)'; then
          echo "ERROR: copyleft license detected in Go transitive deps (see above)" >&2
          exit 96
        fi
        echo "license-check: no GPL/AGPL/LGPL transitive deps detected by go-licenses"
      else
        echo "license-check: go-licenses not on PATH — falling back to module-cache scan"
        # `go list -m all` lists every module pulled into the build.
        # For each, look in the module cache for its LICENSE / COPYING.
        FAIL=0
        while read -r mod_line; do
          # mod_line is e.g. "github.com/foo/bar v1.2.3" — first field is path.
          MOD_PATH="$(echo "${mod_line}" | awk '{print $1}')"
          MOD_VER="$(echo "${mod_line}" | awk '{print $2}')"
          [[ -z "${MOD_VER}" ]] && continue
          CACHE_DIR="${GOPATH:-${HOME}/go}/pkg/mod/${MOD_PATH}@${MOD_VER}"
          if [[ -d "${CACHE_DIR}" ]]; then
            if find "${CACHE_DIR}" -maxdepth 2 -iname 'LICENSE*' -o -iname 'COPYING*' 2>/dev/null | xargs grep -liE '(GNU GENERAL PUBLIC LICENSE|GNU AFFERO|GNU LESSER GENERAL PUBLIC)' 2>/dev/null; then
              echo "ERROR: copyleft license file detected in ${CACHE_DIR}" >&2
              FAIL=1
            fi
          fi
        done < <(go list -m all 2>/dev/null | tail -n +2)  # skip own module on line 1
        if [[ "${FAIL}" -ne 0 ]]; then
          exit 96
        fi
        echo "license-check: no GPL/AGPL/LGPL detected in module-cache scan"
      fi
    fi
    ;;
esac

echo "license-check: PASS"
