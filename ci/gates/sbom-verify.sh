#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# sbom-verify.sh — gate 8: Software Bill of Materials presence + validity.
#
# Verifies dist/sbom.json (when present):
#   - Is valid CycloneDX 1.5 (spec version + bomFormat fields).
#   - Lists at least one component (zero would mean SBOM generation
#     silently failed).
#   - Lists every entry from package.json's `dependencies` block, so we
#     can be confident every prod dep was captured.
#
# Currently only the @1st-flock/donations-embed browser package ships
# an SBOM (it's the only one customers fetch from a CDN where supply-
# chain audit matters most). The other packages can be added later by
# wiring `pnpm run sbom` into their build script + dropping dist/sbom.json.
#
# For non-SBOM packages this gate exits 0 with a no-op message.
# ---------------------------------------------------------------------------
set -euo pipefail

PACKAGE_DIR="${1:?package_dir required}"
PACKAGE_TYPE="${2:?package_type required}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG_PATH="${REPO_ROOT}/${PACKAGE_DIR}"

echo "sbom-verify: package=${PACKAGE_DIR} type=${PACKAGE_TYPE}"

SBOM="${PKG_PATH}/dist/sbom.json"

if [[ ! -f "${SBOM}" ]]; then
  echo "sbom-verify: ${PACKAGE_DIR}/dist/sbom.json not present — package does not ship SBOM, skipping"
  exit 0
fi

# Read + validate the SBOM. Doing this in python because we need
# structured access to the JSON; jq is not on every runner image.
python3 - "${SBOM}" "${PKG_PATH}/package.json" <<'PY'
import json
import sys

sbom_path = sys.argv[1]
pkg_path = sys.argv[2]

with open(sbom_path, "r", encoding="utf-8") as f:
    sbom = json.load(f)

# 1. CycloneDX 1.5 (or higher).
fmt = sbom.get("bomFormat")
if fmt != "CycloneDX":
    sys.stderr.write(f"ERROR: bomFormat='{fmt}', expected 'CycloneDX'\n")
    sys.exit(150)

ver = sbom.get("specVersion", "")
# Accept 1.5 or 1.6 (CycloneDX is forward-compatible at the schema level).
if ver not in ("1.5", "1.6"):
    sys.stderr.write(f"ERROR: specVersion='{ver}', expected '1.5' or '1.6'\n")
    sys.exit(151)

components = sbom.get("components", [])
if not components:
    sys.stderr.write("ERROR: SBOM has zero components — generation likely failed silently\n")
    sys.exit(152)

# 2. Cross-check against package.json's prod deps. Every key in
# `dependencies` MUST appear in components — otherwise the SBOM is
# missing prod deps and would mislead the security team.
with open(pkg_path, "r", encoding="utf-8") as f:
    pkg = json.load(f)

prod_deps = set((pkg.get("dependencies") or {}).keys())

# CycloneDX-npm strips the @scope/ prefix when emitting component
# names (so `@lit/context` becomes `context` in the SBOM). We compare
# the SET of unscoped names — close enough for "is the dep listed at all".
def unscope(name):
    if name.startswith("@") and "/" in name:
        return name.split("/", 1)[1]
    return name

component_names = set()
for c in components:
    name = c.get("name", "")
    component_names.add(name)
    component_names.add(unscope(name))

missing = set()
for dep in prod_deps:
    if dep in component_names:
        continue
    if unscope(dep) in component_names:
        continue
    missing.add(dep)

if missing:
    sys.stderr.write("ERROR: SBOM missing the following prod deps from package.json:\n")
    for m in sorted(missing):
        sys.stderr.write(f"  - {m}\n")
    sys.exit(153)

print(f"sbom-verify: CycloneDX {ver}, {len(components)} components, all prod deps present")
PY

echo "sbom-verify: PASS"
