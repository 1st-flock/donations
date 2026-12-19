#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# vendor-leak-scan.sh — gate 4: third-party vendor name leaks.
#
# 1st Flock's customer-facing surface MUST NOT expose the names of our
# upstream vendors (Plaid, Cloudflare, Anthropic, Stripe, Braintree, Adyen).
# The customer should see "1st Flock" everywhere — not the payment
# processor, the LLM, the bank-aggregator, etc.
#
# Payment-processor brands are stricter still: 1st Flock is processor
# agnostic, so a processor brand may not appear anywhere in a shipped file,
# comments and URLs included, and is not even named in this script. Those
# words are listed only as SHA-256 hashes in ci/processor-brands.sha256;
# every word of every scanned line is hashed and looked up. None of the
# allowances below apply to them, and the self-contained CDN bundle
# (*.iife.global.js), exempt from the other vendor names, is scanned for
# processor brands too.
#
# This gate scans the package's shipped artifacts for those vendor names
# and fails the publish if any are found in customer-facing context. We
# allow:
#   - URLs to vendor docs in source-code COMMENTS (// or /* */ or # — the
#     comment marker has to precede the vendor name on the same line).
#   - Test fixtures (internal/testfixtures, tests/, *.test.* files —
#     these never ship to customers).
#   - The package manifest's `description` / `keywords` may not contain
#     vendor names (those ARE customer-facing).
#
# Patterns we strictly disallow in shipped artifacts (dist, README, src):
#   - The bare word `Plaid`, `Cloudflare`, `Anthropic`, `Stripe`,
#     `Braintree`, `Adyen` outside a comment.
#   - Any payment-processor brand word, anywhere (see above).
# ---------------------------------------------------------------------------
set -euo pipefail

PACKAGE_DIR="${1:?package_dir required}"
PACKAGE_TYPE="${2:?package_type required}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG_PATH="${REPO_ROOT}/${PACKAGE_DIR}"

echo "vendor-leak-scan: package=${PACKAGE_DIR} type=${PACKAGE_TYPE}"

# Token list — extend here as we add new upstream vendors.
VENDORS=(Plaid Cloudflare Anthropic Stripe Braintree Adyen)

# Payment-processor brand words, as SHA-256 hashes (see header).
BRAND_HASHES_FILE="${REPO_ROOT}/ci/processor-brands.sha256"
if ! tr -d '\r' < "${BRAND_HASHES_FILE}" | grep -qE '^[0-9a-f]{64}$'; then
  echo "ERROR: no processor brand hashes in ${BRAND_HASHES_FILE}" >&2
  exit 110
fi

# Build the OR-joined pattern. We anchor on word boundaries (\b) so
# substrings like "stripped" don't false-positive on "Stripe".
VENDOR_REGEX="\b($(IFS='|'; echo "${VENDORS[*]}"))\b"

# Files to scan — same shape as path-leak-scan but we EXCLUDE test
# fixtures and *_test.* / test_* files because vendor names in test data
# are intentional (we test how we handle vendor responses).
SCAN_FILES=()
# Scanned for processor brands only (see the CDN-bundle note below).
BRAND_ONLY_FILES=()

[[ -f "${PKG_PATH}/README.md" ]] && SCAN_FILES+=("${PKG_PATH}/README.md")

case "${PACKAGE_TYPE}" in
  node)
    # dist/: every shipped .js/.cjs/.mjs/.css and the .d.ts type defs.
    # Source maps are NOT scanned because they intentionally embed source
    # text (which we already check in the original sources).
    #
    # *.iife.global.js (the self-contained CDN bundle) is also EXCLUDED
    # — it inlines every runtime dep, so vendor names that appear only
    # inside upstream code (e.g. react-plaid-link's own
    # `throw new Error("Plaid not loaded")`) are unavoidable. The ESM
    # bundle keeps those deps as externals and is still scanned, so any
    # FIRST-PARTY vendor leak still gets caught — only the inlined-deps
    # bundle is exempted from them. It is still scanned for processor
    # brands, which no inlined dependency may carry either.
    if [[ -d "${PKG_PATH}/dist" ]]; then
      while IFS= read -r -d '' f; do
        SCAN_FILES+=("${f}")
      done < <(find "${PKG_PATH}/dist" -type f \( -name '*.js' -o -name '*.cjs' -o -name '*.mjs' -o -name '*.d.ts' -o -name '*.d.cts' -o -name '*.css' \) -not -name '*.iife.global.js' -print0)
      while IFS= read -r -d '' f; do
        BRAND_ONLY_FILES+=("${f}")
      done < <(find "${PKG_PATH}/dist" -type f -name '*.iife.global.js' -print0)
    fi
    # src/ — scan but skip test files.
    if [[ -d "${PKG_PATH}/src" ]]; then
      while IFS= read -r -d '' f; do
        SCAN_FILES+=("${f}")
      done < <(find "${PKG_PATH}/src" -type f \( -name '*.ts' -o -name '*.js' -o -name '*.tsx' -o -name '*.jsx' \) \
                  -not -name '*.test.ts' -not -name '*.test.js' \
                  -not -name '*.spec.ts' -not -name '*.spec.js' \
                  -print0)
    fi
    [[ -f "${PKG_PATH}/package.json" ]] && SCAN_FILES+=("${PKG_PATH}/package.json")
    ;;
  python)
    if [[ -d "${PKG_PATH}/src" ]]; then
      while IFS= read -r -d '' f; do
        SCAN_FILES+=("${f}")
      done < <(find "${PKG_PATH}/src" -type f -name '*.py' -print0)
    fi
    [[ -f "${PKG_PATH}/pyproject.toml" ]] && SCAN_FILES+=("${PKG_PATH}/pyproject.toml")
    ;;
  go)
    while IFS= read -r -d '' f; do
      SCAN_FILES+=("${f}")
    done < <(find "${PKG_PATH}" -type f -name '*.go' \
              -not -name '*_test.go' \
              -not -path "*/internal/testfixtures/*" \
              -not -path "*/vendor/*" \
              -print0)
    [[ -f "${PKG_PATH}/go.mod" ]] && SCAN_FILES+=("${PKG_PATH}/go.mod")
    ;;
esac

if [[ "${#SCAN_FILES[@]}" -eq 0 ]]; then
  echo "vendor-leak-scan: nothing to scan (no dist/, src/, or .go files matched the include set)"
  exit 0
fi

echo "vendor-leak-scan: scanning ${#SCAN_FILES[@]} files for ${VENDORS[*]} and processor brands, ${#BRAND_ONLY_FILES[@]} more for processor brands only"

# We use python to do the actual scan because we need to distinguish
# "vendor name in a comment" from "vendor name in a string literal" —
# bash + grep alone can't reliably do that with line-level granularity.
#
# We write the python helper to a temp file rather than streaming via
# heredoc-into-command-substitution, because the helper's body
# contains apostrophes that confuse bash's outer double-quote parser
# when the substitution is wrapped in `LEAK_REPORT="$(...)"`.
# Use an explicit /tmp template (portable across busybox/BSD/GNU mktemp).
# busybox mktemp on alpine treats `mktemp -t <ARG>` as "ARG is the
# directory" rather than the template, which fails with "Invalid argument"
# when an X-pattern is bundled with -t. The .py extension isn't required
# (we pass the path explicitly to python3), so dropping it simplifies the
# template.
SCANNER_PY="$(mktemp /tmp/vendor_leak_scanner.XXXXXX)"
trap 'rm -f "${SCANNER_PY}"' EXIT
cat > "${SCANNER_PY}" <<'PY'
import hashlib
import re
import sys

regex_src = sys.argv[1]
brand_hashes_file = sys.argv[2]
rest = sys.argv[3:]
# Files after the "--brand-only" marker are checked for processor brands only.
if "--brand-only" in rest:
    cut = rest.index("--brand-only")
    files, brand_only = rest[:cut], set(rest[cut + 1:])
    files = files + rest[cut + 1:]
else:
    files, brand_only = rest, set()
regex = re.compile(regex_src)

with open(brand_hashes_file, "r", encoding="utf-8") as f:
    BRAND_HASHES = {
        l.strip() for l in f if re.fullmatch(r"[0-9a-f]{64}", l.strip())
    }

WORD_SPLIT = re.compile(r"[^A-Za-z0-9]+")
CAMEL_SPLIT = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")


def brand_words(line):
    # Every word, and each camelCase part of it, lower-cased and hashed.
    found = []
    for token in WORD_SPLIT.split(line):
        if not token:
            continue
        parts = CAMEL_SPLIT.split(token)
        for w in [token] + (parts if len(parts) > 1 else []):
            digest = hashlib.sha256(w.lower().encode("utf-8")).hexdigest()
            if digest in BRAND_HASHES:
                found.append(w)
    return found

# Comment markers we recognise. If a vendor name appears AFTER the
# comment marker on the same line, we consider it operator-facing and
# allow it. (User-facing strings — error messages, log lines, README
# prose — are flagged.)
COMMENT_MARKERS = ("//", "#", "*")

leaks = []  # list of (file, lineno, line, matched_vendor)

for path in files:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            for lineno, line in enumerate(f, start=1):
                # Processor brands first: no allowance applies to them.
                brands = brand_words(line)
                if brands:
                    # Report the line number only: printing the line or the
                    # word would put the brand into the CI log.
                    leaks.append((path, lineno, None, "processor brand"))
                    continue
                if path in brand_only:
                    continue
                m = regex.search(line)
                if not m:
                    continue
                vendor = m.group(0)
                # Allow if vendor appears AFTER a comment marker on
                # the same line.
                idx = m.start()
                prefix = line[:idx]
                if any(marker in prefix for marker in COMMENT_MARKERS):
                    continue
                # Allow if the line is a known vendor doc URL (we DO
                # link to vendor docs in plain README prose).
                allowed_hosts = (
                    "cdn.plaid.com",
                    "https://stripe.com/docs",
                    "https://plaid.com/docs",
                )
                if any(host in line for host in allowed_hosts):
                    continue
                # Allow if vendor name is used as a JS global identifier
                # — window.Plaid, globalThis.Plaid, etc — OR as a
                # property-name in a type / object literal (Plaid?: ...).
                # These are dictated by the upstream SDK contract.
                idx_end = m.end()
                # Property-access via dot — any `.<Vendor>` form. This
                # covers window.Plaid, globalThis.Plaid, w.Plaid,
                # (window as Foo).Plaid, this.win.Plaid, etc. We allow
                # ALL property-access uses because a vendor SDK's
                # injected global / property is dictated by the upstream
                # contract and cannot be renamed.
                if prefix.endswith("."):
                    continue
                # Bracket lookup: window["Plaid"], window['Plaid'].
                bracket_lookup_window = (
                    line[max(0, idx - 2):idx] in ('["', "['")
                )
                if bracket_lookup_window:
                    continue
                # Property-name in type/object literal: `Plaid?:` or
                # `Plaid:`.
                next_chars = line[idx_end:idx_end + 2]
                if next_chars.startswith("?:") or next_chars.startswith(":"):
                    continue
                leaks.append((path, lineno, line.rstrip("\n"), vendor))
    except OSError:
        print("vendor-leak-scan: skipped (read error): " + path,
              file=sys.stderr)
        continue

if leaks:
    for path, lineno, line, vendor in leaks:
        if line is None:
            print(path + ":" + str(lineno) + ": vendor=" + vendor)
        else:
            print(path + ":" + str(lineno) + ": vendor=" + vendor +
                  " line=" + repr(line))
    sys.exit(110)
PY

set +e
LEAK_REPORT="$(python3 "${SCANNER_PY}" "${VENDOR_REGEX}" "${BRAND_HASHES_FILE}" "${SCAN_FILES[@]}" --brand-only ${BRAND_ONLY_FILES[@]+"${BRAND_ONLY_FILES[@]}"})"
status=$?
set -e

if [[ "${status}" -ne 0 ]]; then
  echo "ERROR: vendor-name leak detected in customer-facing context:" >&2
  echo "${LEAK_REPORT}" >&2
  echo "" >&2
  echo "Fix: rephrase user-facing strings, README prose, and dist/ artifacts" >&2
  echo "     to refer to '1st Flock' instead of the upstream vendor. If the" >&2
  echo "     reference must stay (e.g. operator-only debug log), move it" >&2
  echo "     behind a // or # comment so the gate ignores it. A processor" >&2
  echo "     brand has no such allowance: remove it." >&2
  exit 110
fi

echo "vendor-leak-scan: no vendor-name leaks in customer-facing context"
