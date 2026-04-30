#!/usr/bin/env bash
# Plan 5B v1.2-C — spec drift detector.
#
# Compares freshly-generated typed clients (TypeScript, Python, Go)
# against the committed snapshot baseline at
# `donations-embed/codegen/snapshots/v<version>/` and classifies every
# difference as either:
#
#   - additive  — new file, new field, new type, new enum value.
#                 Considered backwards-compatible. Exits 0.
#   - removing  — deleted file, deleted field, removed type, renamed
#                 type or field, removed enum value. Considered a
#                 breaking change. Exits 1 and demands an explicit
#                 version bump + snapshot regeneration.
#
# The baseline target version is derived from the `info.version` field
# of `openapi.yaml` (NOT the package.json version, which tracks the
# embeddable web component build, not the API contract).
#
# Lifecycle on a normal PR:
#   1. PR touches openapi.yaml → CI runs run.sh → CI runs this script.
#   2. If the snapshot for the current spec version is missing
#      (first-time bootstrap), the script regenerates the snapshot in
#      place and exits 0 with a "commit it" instruction.
#   3. Otherwise diff each language's model directory against the
#      snapshot. Additive-only diffs pass; any removal fails.
#
# Lifecycle on an intentional breaking change:
#   1. Engineer bumps `openapi.yaml` info.version (semver major).
#   2. Engineer deletes the old snapshot directory.
#   3. Engineer re-runs this script — bootstraps a fresh snapshot for
#      the new version.
#   4. Engineer commits the new snapshot alongside the spec edit.
#
# Exits:
#   0 on clean / additive-only diffs / first-time bootstrap.
#   1 on any removing diff.
#   2 on internal failure (codegen broken, missing tools, etc.).

set -euo pipefail

# ---------------------------------------------------------------------------
# Resolve paths. Robust to being source'd or executed from anywhere.
# ---------------------------------------------------------------------------

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PKG_DIR}"

# `realpath` is not always present on stock macOS. Fall back to a
# python one-liner if needed.
if command -v realpath >/dev/null 2>&1; then
	OUTPUT_DIR="$(realpath "${PKG_DIR}/../codegen-output")"
else
	OUTPUT_DIR="$(python3 -c "import os,sys; print(os.path.realpath(sys.argv[1]))" "${PKG_DIR}/../codegen-output")"
fi

# ---------------------------------------------------------------------------
# Derive version from openapi.yaml `info.version` (the API contract
# version), NOT package.json (which is the npm build cadence).
# ---------------------------------------------------------------------------

OPENAPI="${PKG_DIR}/openapi.yaml"
if [[ ! -f "${OPENAPI}" ]]; then
	echo "::error::expected ${OPENAPI}, not found" >&2
	exit 2
fi

# Pull the first `version: <semver>` line in the top-level info block.
# `awk` keeps us free of a yaml-parser dependency.
VERSION="$(awk '
	/^info:/ { in_info=1; next }
	in_info && /^[a-zA-Z]/ && !/^[[:space:]]/ { in_info=0 }
	in_info && /^[[:space:]]*version:[[:space:]]/ {
		gsub(/^[[:space:]]*version:[[:space:]]*/, "")
		gsub(/^[\"'\'']|[\"'\'']$/, "")
		print
		exit
	}
' "${OPENAPI}")"

if [[ -z "${VERSION}" ]]; then
	echo "::error::could not parse info.version from ${OPENAPI}" >&2
	exit 2
fi

SNAPSHOT_DIR="${SCRIPT_DIR}/snapshots/v${VERSION}"

# ---------------------------------------------------------------------------
# Color output (only when stdout is a tty — no escape codes in CI logs).
# ---------------------------------------------------------------------------

if [[ -t 1 ]]; then
	C_RED=$'\033[31m'
	C_GREEN=$'\033[32m'
	C_YELLOW=$'\033[33m'
	C_BOLD=$'\033[1m'
	C_RESET=$'\033[0m'
else
	C_RED=""
	C_GREEN=""
	C_YELLOW=""
	C_BOLD=""
	C_RESET=""
fi

# ---------------------------------------------------------------------------
# Helpers.
# ---------------------------------------------------------------------------

# Copy the v1.0.0-baseline-shaped subset out of OUTPUT_DIR into
# SNAPSHOT_DIR. Tracks ONLY model/type files — runtime client files
# (configuration, base, common, request helpers) change between
# generator versions and would dominate every diff with noise.
populate_snapshot() {
	local dest="$1"
	mkdir -p "${dest}/typescript-axios" "${dest}/python" "${dest}/go"

	# TypeScript: copy models/ and api/. The openapi-generator emits
	# both the model interfaces (models/) and the typed Axios call
	# definitions (api/) — the API surface diff catches removed
	# endpoints, which the models/ directory alone would miss.
	if [[ -d "${OUTPUT_DIR}/typescript-axios/models" ]]; then
		cp -R "${OUTPUT_DIR}/typescript-axios/models" "${dest}/typescript-axios/"
	fi
	if [[ -d "${OUTPUT_DIR}/typescript-axios/api" ]]; then
		cp -R "${OUTPUT_DIR}/typescript-axios/api" "${dest}/typescript-axios/"
	fi

	# Python: only the models/ directory under the package.
	if [[ -d "${OUTPUT_DIR}/python/donations_embed_generated/models" ]]; then
		cp -R "${OUTPUT_DIR}/python/donations_embed_generated/models" "${dest}/python/"
	fi

	# Go: model_*.go are flat at the package root. Preserve only those
	# (api_*.go and runtime client files would balloon the snapshot
	# and obscure schema-level drift).
	find "${OUTPUT_DIR}/go" -maxdepth 1 -name "model_*.go" -exec cp {} "${dest}/go/" \;
}

# Resolve the "current" directory for a given language (mirror of
# what populate_snapshot would copy for it).
current_dir_for_lang() {
	local lang="$1"
	case "${lang}" in
		typescript-axios)
			echo "${OUTPUT_DIR}/typescript-axios"
			;;
		python)
			echo "${OUTPUT_DIR}/python/donations_embed_generated"
			;;
		go)
			# Go output is flat — synthesise a temp dir holding only
			# model_*.go so the diff matches the snapshot shape.
			local tmp
			tmp="$(mktemp -d)"
			find "${OUTPUT_DIR}/go" -maxdepth 1 -name "model_*.go" -exec cp {} "${tmp}/" \;
			echo "${tmp}"
			;;
		*)
			echo "::error::unknown language: ${lang}" >&2
			return 1
			;;
	esac
}

# Resolve the snapshot root for a given language.
snapshot_dir_for_lang() {
	local lang="$1"
	case "${lang}" in
		typescript-axios) echo "${SNAPSHOT_DIR}/typescript-axios" ;;
		python) echo "${SNAPSHOT_DIR}/python" ;;
		go) echo "${SNAPSHOT_DIR}/go" ;;
		*) return 1 ;;
	esac
}

# Within a "current" tree, return the subdirectories that we actually
# diff against the snapshot. (Lets the snapshot ignore generator
# scaffolding like configuration.ts / __init__.py / utils.go.)
relevant_subdirs_for_lang() {
	local lang="$1"
	case "${lang}" in
		typescript-axios) echo "models api" ;;
		python) echo "models" ;;
		go) echo "" ;;  # Go is flat — see special-case below.
		*) return 1 ;;
	esac
}

# Fallback line-based classifier used when `_classify_diff.py` either
# can't handle the file extension or fails to parse. Strips noise that
# flips on every regen (timestamps, comment reflows, redundant
# manifest lines that openapi-generator emits) and counts the
# remaining `<` / `>` lines. Any meaningful `<` line is treated as a
# removal and fails the check.
#
# This is the conservative path — used only when the AST classifier
# bows out. Mutates the parent shell's `EXIT_CODE`,
# `TOTAL_CHANGED_ADDITIVE`, `TOTAL_CHANGED_REMOVING` (per-language
# tallies) by virtue of being called inside the same shell, not a
# subshell.
classify_via_lines() {
	local file_a="$1"
	local file_b="$2"

	local removed_lines added_lines
	removed_lines="$(diff "${file_a}" "${file_b}" | grep '^<' || true)"
	added_lines="$(diff "${file_a}" "${file_b}" | grep '^>' || true)"

	local removed_meaningful added_meaningful
	if [[ -z "${removed_lines}" ]]; then
		removed_meaningful=0
	else
		removed_meaningful=$(printf '%s\n' "${removed_lines}" | grep -cvE \
			-e '^<[[:space:]]*$' \
			-e '^<[[:space:]]*//' \
			-e '^<[[:space:]]*\*' \
			-e '^<[[:space:]]*/\*' \
			-e '^<[[:space:]]*"""' \
			-e '^<[[:space:]]*#' \
			|| true)
	fi

	if [[ -z "${added_lines}" ]]; then
		added_meaningful=0
	else
		added_meaningful=$(printf '%s\n' "${added_lines}" | grep -cvE \
			-e '^>[[:space:]]*$' \
			-e '^>[[:space:]]*//' \
			-e '^>[[:space:]]*\*' \
			-e '^>[[:space:]]*/\*' \
			-e '^>[[:space:]]*"""' \
			-e '^>[[:space:]]*#' \
			|| true)
	fi

	if [[ ${removed_meaningful} -gt 0 ]]; then
		echo "    ${C_RED}CHANGED: $(basename "${file_a}") (-${removed_meaningful}/+${added_meaningful} meaningful, line-fallback)${C_RESET}"
		EXIT_CODE=1
		TOTAL_CHANGED_REMOVING=$((TOTAL_CHANGED_REMOVING + 1))
	elif [[ ${added_meaningful} -gt 0 ]]; then
		echo "    ${C_GREEN}CHANGED: $(basename "${file_a}") (additive only +${added_meaningful}, line-fallback)${C_RESET}"
		TOTAL_CHANGED_ADDITIVE=$((TOTAL_CHANGED_ADDITIVE + 1))
	fi
}

# ---------------------------------------------------------------------------
# Step 1: First-time bootstrap.
# ---------------------------------------------------------------------------

if [[ ! -d "${SNAPSHOT_DIR}" ]]; then
	echo "${C_YELLOW}No snapshot for v${VERSION} — bootstrapping baseline.${C_RESET}"
	echo "Regenerating types via codegen/run.sh..."

	# Wipe OUTPUT_DIR first — openapi-generator does NOT clean stale
	# files between runs, so a removed schema would leave its old
	# model file behind. That would mask removals during drift
	# detection. We defensively rm the regenerable output and let
	# run.sh repopulate it.
	if [[ -d "${OUTPUT_DIR}" ]]; then
		rm -rf "${OUTPUT_DIR}"
	fi

	# `bash codegen/run.sh` is idempotent and writes to OUTPUT_DIR.
	if ! bash "${SCRIPT_DIR}/run.sh"; then
		echo "${C_RED}::error::codegen run.sh failed during bootstrap${C_RESET}" >&2
		exit 2
	fi

	mkdir -p "${SNAPSHOT_DIR}"
	populate_snapshot "${SNAPSHOT_DIR}"

	# Sanity: the bootstrap should have produced at least one file per
	# language; if not, something upstream is broken.
	bootstrap_count_ts=$(find "${SNAPSHOT_DIR}/typescript-axios" -type f 2>/dev/null | wc -l | tr -d ' ')
	bootstrap_count_py=$(find "${SNAPSHOT_DIR}/python" -type f 2>/dev/null | wc -l | tr -d ' ')
	bootstrap_count_go=$(find "${SNAPSHOT_DIR}/go" -type f 2>/dev/null | wc -l | tr -d ' ')

	echo ""
	echo "${C_GREEN}${C_BOLD}Snapshot baseline written to ${SNAPSHOT_DIR}${C_RESET}"
	echo "  typescript-axios: ${bootstrap_count_ts} files"
	echo "  python:           ${bootstrap_count_py} files"
	echo "  go:               ${bootstrap_count_go} files"
	echo ""
	echo "${C_BOLD}Next:${C_RESET} commit the snapshot directory."
	exit 0
fi

# ---------------------------------------------------------------------------
# Step 2: Regenerate current types.
# ---------------------------------------------------------------------------

echo "Regenerating current types via codegen/run.sh..."

# Wipe OUTPUT_DIR — openapi-generator leaves stale model files for
# schemas that were removed from the spec, which would mask removals
# in the diff. The directory is regenerable and gitignored.
if [[ -d "${OUTPUT_DIR}" ]]; then
	rm -rf "${OUTPUT_DIR}"
fi

CODEGEN_LOG="$(mktemp)"
trap 'rm -f "${CODEGEN_LOG}"' EXIT
if ! bash "${SCRIPT_DIR}/run.sh" >"${CODEGEN_LOG}" 2>&1; then
	echo "${C_RED}::error::codegen run.sh failed${C_RESET}" >&2
	echo "--- run.sh output ---" >&2
	cat "${CODEGEN_LOG}" >&2
	exit 2
fi

# ---------------------------------------------------------------------------
# Step 3 + 4: Diff each language tree, classify, accumulate exit code.
# ---------------------------------------------------------------------------

EXIT_CODE=0
TOTAL_ADDED=0
TOTAL_REMOVED=0
TOTAL_CHANGED_ADDITIVE=0
TOTAL_CHANGED_REMOVING=0

# Header banner
echo ""
echo "${C_BOLD}Drift detection vs snapshot v${VERSION}${C_RESET}"
echo "----------------------------------------"

for LANG in typescript-axios python go; do
	echo ""
	echo "${C_BOLD}[${LANG}]${C_RESET}"

	SNAP_LANG_DIR="$(snapshot_dir_for_lang "${LANG}")"
	CUR_LANG_DIR="$(current_dir_for_lang "${LANG}")"

	if [[ ! -d "${SNAP_LANG_DIR}" ]]; then
		echo "  ${C_YELLOW}WARN: snapshot directory ${SNAP_LANG_DIR} missing — skipping${C_RESET}"
		continue
	fi
	if [[ ! -d "${CUR_LANG_DIR}" ]]; then
		echo "  ${C_RED}::error:: current directory ${CUR_LANG_DIR} missing — codegen produced nothing${C_RESET}" >&2
		EXIT_CODE=2
		continue
	fi

	# Determine which subdirectories to diff (per-language).
	SUBDIRS="$(relevant_subdirs_for_lang "${LANG}")"

	# For each subdirectory in the snapshot (or the flat snapshot for
	# Go), diff against its sibling in the current tree.
	if [[ -z "${SUBDIRS}" ]]; then
		# Flat layout (Go). Diff snapshot dir vs current temp dir.
		SUBDIR_PAIRS=("${SNAP_LANG_DIR}|${CUR_LANG_DIR}")
	else
		SUBDIR_PAIRS=()
		for SUBDIR in ${SUBDIRS}; do
			SUBDIR_PAIRS+=("${SNAP_LANG_DIR}/${SUBDIR}|${CUR_LANG_DIR}/${SUBDIR}")
		done
	fi

	for PAIR in "${SUBDIR_PAIRS[@]}"; do
		SNAP_SUB="${PAIR%|*}"
		CUR_SUB="${PAIR#*|}"
		LABEL="$(basename "${SNAP_SUB}")"

		if [[ ! -d "${SNAP_SUB}" ]]; then
			echo "  ${C_YELLOW}skip ${LABEL}/: not in snapshot${C_RESET}"
			continue
		fi
		if [[ ! -d "${CUR_SUB}" ]]; then
			echo "  ${C_RED}FAIL ${LABEL}/: missing in current — entire subtree removed${C_RESET}"
			EXIT_CODE=1
			TOTAL_REMOVED=$((TOTAL_REMOVED + 1))
			continue
		fi

		# `diff -rq` enumerates added / removed / changed files.
		DIFF_OUT="$(diff -rq "${SNAP_SUB}" "${CUR_SUB}" 2>/dev/null || true)"

		# Files Only-in-snapshot = removed (FAIL).
		REMOVED_FILES=$(echo "${DIFF_OUT}" | grep "^Only in ${SNAP_SUB}" || true)
		REMOVED_COUNT=0
		if [[ -n "${REMOVED_FILES}" ]]; then
			REMOVED_COUNT=$(echo "${REMOVED_FILES}" | wc -l | tr -d ' ')
		fi

		# Files Only-in-current = added (OK).
		ADDED_FILES=$(echo "${DIFF_OUT}" | grep "^Only in ${CUR_SUB}" || true)
		ADDED_COUNT=0
		if [[ -n "${ADDED_FILES}" ]]; then
			ADDED_COUNT=$(echo "${ADDED_FILES}" | wc -l | tr -d ' ')
		fi

		# Files that differ — need line-level classification.
		CHANGED_LINES=$(echo "${DIFF_OUT}" | grep "^Files .* differ" || true)
		CHANGED_COUNT=0
		if [[ -n "${CHANGED_LINES}" ]]; then
			CHANGED_COUNT=$(echo "${CHANGED_LINES}" | wc -l | tr -d ' ')
		fi

		echo "  ${LABEL}/: +${ADDED_COUNT} added, -${REMOVED_COUNT} removed, ~${CHANGED_COUNT} changed"

		TOTAL_ADDED=$((TOTAL_ADDED + ADDED_COUNT))
		TOTAL_REMOVED=$((TOTAL_REMOVED + REMOVED_COUNT))

		# Removed files = breaking.
		if [[ ${REMOVED_COUNT} -gt 0 ]]; then
			while IFS= read -r line; do
				[[ -z "${line}" ]] && continue
				removed_name="${line#Only in ${SNAP_SUB}: }"
				echo "    ${C_RED}REMOVED: ${LABEL}/${removed_name}${C_RESET}"
			done <<<"${REMOVED_FILES}"
			EXIT_CODE=1
		fi

		# Added files = additive.
		if [[ ${ADDED_COUNT} -gt 0 ]]; then
			while IFS= read -r line; do
				[[ -z "${line}" ]] && continue
				added_name="${line#Only in ${CUR_SUB}: }"
				echo "    ${C_GREEN}ADDED:   ${LABEL}/${added_name}${C_RESET}"
			done <<<"${ADDED_FILES}"
		fi

		# Changed files — defer to the Python AST/regex classifier in
		# `_classify_diff.py` for `.py`, `.ts`, `.go` (which understands
		# openapi-generator's redundant manifest lines like
		# `__properties: ClassVar[List[str]] = [...]` and enum-validator
		# `set([...])` blocks). For any other extension, fall back to a
		# noise-filtered line counter.
		if [[ ${CHANGED_COUNT} -gt 0 ]]; then
			while IFS= read -r line; do
				[[ -z "${line}" ]] && continue
				file_a="$(echo "${line}" | sed -E 's/^Files (.*) and (.*) differ$/\1/')"
				file_b="$(echo "${line}" | sed -E 's/^Files (.*) and (.*) differ$/\2/')"
				ext="${file_a##*.}"

				case "${ext}" in
					py|ts|go)
						classifier_out="$(python3 "${SCRIPT_DIR}/_classify_diff.py" "${file_a}" "${file_b}" 2>&1 || true)"
						verdict="${classifier_out%% *}"
						detail="${classifier_out#* }"
						case "${verdict}" in
							ADDITIVE)
								echo "    ${C_GREEN}CHANGED: $(basename "${file_a}") (additive only +${detail})${C_RESET}"
								TOTAL_CHANGED_ADDITIVE=$((TOTAL_CHANGED_ADDITIVE + 1))
								;;
							REMOVING)
								echo "    ${C_RED}CHANGED: $(basename "${file_a}") — ${detail}${C_RESET}"
								EXIT_CODE=1
								TOTAL_CHANGED_REMOVING=$((TOTAL_CHANGED_REMOVING + 1))
								;;
							UNCHANGED)
								# Pure metadata churn (timestamp, comment
								# reflow, generator-version stamp). Silent.
								:
								;;
							FALLBACK|*)
								# Classifier couldn't handle this file —
								# fall through to the line-based safety net.
								classify_via_lines "${file_a}" "${file_b}"
								;;
						esac
						;;
					*)
						classify_via_lines "${file_a}" "${file_b}"
						;;
				esac
			done <<<"${CHANGED_LINES}"
		fi
	done
done

# ---------------------------------------------------------------------------
# Step 5: Summary + exit.
# ---------------------------------------------------------------------------

echo ""
echo "----------------------------------------"
echo "${C_BOLD}Summary${C_RESET}"
echo "  +${TOTAL_ADDED} files added"
echo "  -${TOTAL_REMOVED} files removed"
echo "  ~${TOTAL_CHANGED_ADDITIVE} files changed (additive)"
echo "  ~${TOTAL_CHANGED_REMOVING} files changed (removing)"
echo ""

if [[ ${EXIT_CODE} -eq 0 ]]; then
	additions=$((TOTAL_ADDED + TOTAL_CHANGED_ADDITIVE))
	echo "${C_GREEN}${C_BOLD}drift detection: clean, ${additions} addition(s)${C_RESET}"
	exit 0
elif [[ ${EXIT_CODE} -eq 1 ]]; then
	echo "${C_RED}${C_BOLD}drift detection: BREAKING CHANGES detected${C_RESET}"
	echo ""
	echo "Removing or renaming a generated symbol is a breaking change for any"
	echo "customer who has pinned to v${VERSION}. To accept this drift:"
	echo ""
	echo "  1. Bump openapi.yaml info.version (semver major)."
	echo "  2. Delete ${SNAPSHOT_DIR/${PWD}\//}"
	echo "  3. Re-run: bash codegen/check-drift.sh"
	echo "     (regenerates the snapshot for the new version)"
	echo "  4. Commit the new snapshot directory alongside the spec edit."
	exit 1
else
	echo "${C_RED}${C_BOLD}drift detection: internal failure (exit=${EXIT_CODE})${C_RESET}"
	exit 2
fi
