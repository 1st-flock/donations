#!/usr/bin/env bash
# Plan 5B v1.2-C5 — bash test harness for check-drift.sh.
#
# `bats` would give nicer output, but it's not always installed and
# isn't on CI by default. Raw bash assertions are sufficient.
#
# This harness:
#   1. Stashes the live snapshot directory + a copy of openapi.yaml
#      into temp storage.
#   2. Runs four scenarios end-to-end:
#        T1. Bootstrap — snapshot dir absent → check-drift creates it,
#            exits 0, "commit it" message.
#        T2. Clean — snapshot present, no spec changes → exits 0,
#            "drift detection: clean".
#        T3. Additive — add a new optional field to the spec → exits 0,
#            "additive only" classification.
#        T4. Removing — drop a field from the spec → exits 1, "removed
#            field: ..." classification.
#   3. Restores the original snapshot + openapi.yaml on EXIT regardless
#      of pass/fail (trap).
#
# Run from anywhere — the script chdirs to donations-embed/ itself.
#
# Exits 0 if every scenario passed, 1 if any scenario failed.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PKG_DIR}"

CHECK_DRIFT="${SCRIPT_DIR}/check-drift.sh"
OPENAPI="${PKG_DIR}/openapi.yaml"
SNAPSHOTS="${SCRIPT_DIR}/snapshots"
OPENAPI_BACKUP="$(mktemp)"
SNAPSHOT_BACKUP="$(mktemp -d)"

PASS_COUNT=0
FAIL_COUNT=0
FAILURES=()

# --------------------------------------------------------------------------
# Restore-on-exit trap. Runs whether the harness passes, fails, or
# CTRL-C'd mid-run. Critical — the test scenarios mutate openapi.yaml
# and the snapshot directory.
# --------------------------------------------------------------------------

restore() {
	# Restore openapi.yaml.
	if [[ -f "${OPENAPI_BACKUP}" ]]; then
		cp "${OPENAPI_BACKUP}" "${OPENAPI}"
		rm -f "${OPENAPI_BACKUP}"
	fi
	# Restore snapshots/.
	if [[ -d "${SNAPSHOT_BACKUP}" ]]; then
		# Wipe whatever the test scenarios left behind, then re-hydrate.
		if [[ -d "${SNAPSHOTS}" ]]; then
			# Keep README.md if it exists in the live tree.
			rm -rf "${SNAPSHOTS}/v"*  2>/dev/null || true
		fi
		mkdir -p "${SNAPSHOTS}"
		# `cp -R src/. dst/` copies contents (incl. dotfiles) into dst/.
		cp -R "${SNAPSHOT_BACKUP}/." "${SNAPSHOTS}/"
		rm -rf "${SNAPSHOT_BACKUP}"
	fi
}
trap restore EXIT

# --------------------------------------------------------------------------
# Snapshot the world we'll mutate.
# --------------------------------------------------------------------------

cp "${OPENAPI}" "${OPENAPI_BACKUP}"
if [[ -d "${SNAPSHOTS}" ]]; then
	cp -R "${SNAPSHOTS}/." "${SNAPSHOT_BACKUP}/"
fi

# --------------------------------------------------------------------------
# Tiny assertion helpers.
# --------------------------------------------------------------------------

assert_eq() {
	local label="$1" expected="$2" actual="$3"
	if [[ "${expected}" == "${actual}" ]]; then
		echo "  PASS ${label}: ${actual}"
		PASS_COUNT=$((PASS_COUNT + 1))
	else
		echo "  FAIL ${label}: expected ${expected}, got ${actual}"
		FAIL_COUNT=$((FAIL_COUNT + 1))
		FAILURES+=("${label}: expected ${expected}, got ${actual}")
	fi
}

assert_contains() {
	local label="$1" needle="$2" haystack="$3"
	if grep -qF "${needle}" <<<"${haystack}"; then
		echo "  PASS ${label}: contains '${needle}'"
		PASS_COUNT=$((PASS_COUNT + 1))
	else
		echo "  FAIL ${label}: missing '${needle}'"
		echo "    haystack first 20 lines:"
		head -20 <<<"${haystack}" | sed 's/^/      /'
		FAIL_COUNT=$((FAIL_COUNT + 1))
		FAILURES+=("${label}: missing '${needle}'")
	fi
}

assert_not_contains() {
	local label="$1" needle="$2" haystack="$3"
	if ! grep -qF "${needle}" <<<"${haystack}"; then
		echo "  PASS ${label}: does not contain '${needle}'"
		PASS_COUNT=$((PASS_COUNT + 1))
	else
		echo "  FAIL ${label}: unexpectedly contains '${needle}'"
		FAIL_COUNT=$((FAIL_COUNT + 1))
		FAILURES+=("${label}: unexpectedly contains '${needle}'")
	fi
}

run_check_drift() {
	# Force colour off so assert_contains matches don't have to deal
	# with ANSI escapes.
	NO_COLOR=1 TERM=dumb bash "${CHECK_DRIFT}" 2>&1 < /dev/null
}

# --------------------------------------------------------------------------
# T1: Bootstrap — no snapshot directory present at all.
# --------------------------------------------------------------------------

echo ""
echo "==> T1: Bootstrap — snapshot directory absent"
rm -rf "${SNAPSHOTS}"/v* 2>/dev/null || true
T1_OUT="$(run_check_drift)"
T1_EXIT=$?

assert_eq    "T1 exit code" "0" "${T1_EXIT}"
assert_contains "T1 message" "bootstrapping baseline" "${T1_OUT}"
assert_contains "T1 created snapshot dir" "Snapshot baseline written to" "${T1_OUT}"
if [[ -d "${SNAPSHOTS}/v1.0.0" ]]; then
	echo "  PASS T1 snapshot dir created"
	PASS_COUNT=$((PASS_COUNT + 1))
else
	echo "  FAIL T1 snapshot dir NOT created"
	FAIL_COUNT=$((FAIL_COUNT + 1))
	FAILURES+=("T1 snapshot dir NOT created")
fi

# --------------------------------------------------------------------------
# T2: Clean — re-run with the snapshot in place and no spec changes.
# --------------------------------------------------------------------------

echo ""
echo "==> T2: Clean — no spec changes"
T2_OUT="$(run_check_drift)"
T2_EXIT=$?

assert_eq    "T2 exit code" "0" "${T2_EXIT}"
assert_contains    "T2 message" "drift detection: clean" "${T2_OUT}"
assert_not_contains "T2 no breaking msg" "BREAKING CHANGES" "${T2_OUT}"

# --------------------------------------------------------------------------
# T3: Additive — add a new optional field to the Donation schema.
# --------------------------------------------------------------------------

echo ""
echo "==> T3: Additive — add a new optional field"
# In-place edit using awk: insert a `donor_phone` line after `donor_email`
# inside the Donation properties block.
awk '
	BEGIN { in_donation_props = 0; printed_phone = 0 }
	/^    Donation:/ { in_donation = 1 }
	in_donation && /^      properties:/ { in_donation_props = 1 }
	in_donation_props && /^        donor_email:/ && !printed_phone {
		print
		print "        donor_phone: { type: string, description: \"TEST: optional phone for receipt SMS.\" }"
		printed_phone = 1
		next
	}
	# Exit the donation props block when we hit a sibling (next schema).
	in_donation_props && /^    [A-Z]/ && !/^    Donation:/ {
		in_donation_props = 0
		in_donation = 0
	}
	{ print }
' "${OPENAPI}" > "${OPENAPI}.tmp" && mv "${OPENAPI}.tmp" "${OPENAPI}"

T3_OUT="$(run_check_drift)"
T3_EXIT=$?

assert_eq    "T3 exit code" "0" "${T3_EXIT}"
assert_contains "T3 additive msg" "drift detection: clean" "${T3_OUT}"
assert_contains "T3 reports addition" "addition" "${T3_OUT}"
assert_not_contains "T3 no breaking msg" "BREAKING CHANGES" "${T3_OUT}"

# Restore openapi.yaml before T4.
cp "${OPENAPI_BACKUP}" "${OPENAPI}"

# --------------------------------------------------------------------------
# T4: Removing — drop the donor_email field from the Donation schema.
# --------------------------------------------------------------------------

echo ""
echo "==> T4: Removing — drop a required field"
# Remove BOTH occurrences in the Donation block:
#   - the `- donor_email` line in the required list
#   - the `donor_email: { type: string }` line in the properties block
awk '
	/^    Donation:/ { in_donation = 1 }
	in_donation && /^    [A-Z]/ && !/^    Donation:/ { in_donation = 0 }
	in_donation && /^[[:space:]]*-[[:space:]]*donor_email[[:space:]]*$/ { next }
	in_donation && /^[[:space:]]*donor_email:[[:space:]]*\{/ { next }
	{ print }
' "${OPENAPI}" > "${OPENAPI}.tmp" && mv "${OPENAPI}.tmp" "${OPENAPI}"

T4_OUT="$(run_check_drift)"
T4_EXIT=$?

assert_eq    "T4 exit code" "1" "${T4_EXIT}"
assert_contains "T4 breaking msg" "BREAKING CHANGES detected" "${T4_OUT}"
assert_contains "T4 reports removed field" "removed field" "${T4_OUT}"
assert_contains "T4 names the field"  "donor_email" "${T4_OUT}"
assert_contains "T4 instructions" "Bump openapi.yaml info.version" "${T4_OUT}"

# --------------------------------------------------------------------------
# Summary.
# --------------------------------------------------------------------------

echo ""
echo "========================================"
echo "Test summary: ${PASS_COUNT} passed, ${FAIL_COUNT} failed"
if [[ ${FAIL_COUNT} -gt 0 ]]; then
	echo ""
	echo "Failures:"
	for f in "${FAILURES[@]}"; do
		echo "  - ${f}"
	done
	exit 1
fi
echo "All scenarios passed."
exit 0
