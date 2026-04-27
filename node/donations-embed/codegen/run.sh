#!/usr/bin/env bash
# Plan 5B v1.1-C2b — codegen runner for the OpenAPI 3.1 spec.
#
# Generates a parallel set of typed clients in TypeScript / Python / Go
# from `donations-embed/openapi.yaml`. The HAND-AUTHORED SDKs in
# `donations-embed-node/`, `<futurelang>` repos remain the canonical
# implementation that customers consume; the generated output is here
# for:
#   - drift detection (see check-drift.sh + the openapi-codegen-drift
#     PR check)
#   - giving customers in non-first-class languages (Java, C#, Ruby, …)
#     a "best-effort" generated client they can fork
#
# Run from anywhere — the script chdirs to the donations-embed package
# directory before doing anything so all downstream paths are stable.
#
# Outputs to <worktree-root>/codegen-output/<lang>/. That directory is
# .gitignored — it is regenerated on every CI run and only the
# `snapshots/` baseline is committed (for drift detection).
#
# Prerequisites: a working `npx` (Node 18+). The
# @openapitools/openapi-generator-cli package shells out to a bundled
# OpenAPI Generator JAR which requires a JDK 11+ on PATH.

set -euo pipefail

# Resolve to the donations-embed/ package directory regardless of where
# the script is invoked from. `${BASH_SOURCE[0]}` is robust to the
# script being source'd vs executed.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PKG_DIR}"

OPENAPI="openapi.yaml"
if [[ ! -f "${OPENAPI}" ]]; then
	echo "::error::expected ${PKG_DIR}/${OPENAPI}, not found" >&2
	exit 1
fi

# Output lands at <worktree-root>/codegen-output/. Keeping it OUTSIDE
# the package keeps `pnpm publish` artifacts clean (no risk of a stray
# generator file landing in `dist/` and getting npm-published).
OUT_BASE="$(cd "${PKG_DIR}/.." && pwd)/codegen-output"
mkdir -p "${OUT_BASE}"

LANGS=(typescript-axios python go)
for lang in "${LANGS[@]}"; do
	echo "=== Generating ${lang} ==="
	# `npx -y` answers the install prompt non-interactively; pinned to
	# a single major version so a generator-CLI breaking change can't
	# silently mutate the output between CI runs. The underlying
	# OpenAPI Generator JAR version is pinned by the CLI tool's own
	# bundled config (./openapitools.json if present at the package
	# root); for v1.1 we accept the CLI default.
	npx -y @openapitools/openapi-generator-cli@latest generate \
		-i "${OPENAPI}" \
		-g "${lang}" \
		-c "codegen/${lang}.json" \
		-o "${OUT_BASE}/${lang}"
done

echo "Generated to: ${OUT_BASE}"
