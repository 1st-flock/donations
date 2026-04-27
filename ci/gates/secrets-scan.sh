#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# secrets-scan.sh — gate 1: detect committed secrets / credentials.
#
# Uses gitleaks (https://github.com/gitleaks/gitleaks) which carries a
# canonical ruleset covering AWS/GCP/Azure keys, npm/PyPI tokens, JWTs,
# private keys, generic high-entropy strings, etc.
#
# Two modes:
#   - If GITLEAKS_SOURCE_MODE=git  (the default in our pipelines), gitleaks
#     scans the full git history of the repo. We pass --redact so the
#     CI log shows hits without leaking the secret itself.
#   - If GITLEAKS_SOURCE_MODE=files, gitleaks scans the working tree
#     (--no-git). Used when the runner has shallow-cloned and history
#     isn't available.
#
# This gate runs on the WHOLE REPOSITORY, not just <package_dir>. A
# secret committed anywhere in the monorepo is a release blocker — even
# if it's outside the package being published, it's still in the git
# history of any tag the gate is supposed to protect.
# ---------------------------------------------------------------------------
set -euo pipefail

PACKAGE_DIR="${1:?package_dir required}"
PACKAGE_TYPE="${2:?package_type required}"

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

echo "secrets-scan: scanning ${REPO_ROOT} for committed secrets"
echo "secrets-scan: package=${PACKAGE_DIR} type=${PACKAGE_TYPE}"

# Locate gitleaks. In our GitLab CI we run inside the
# zricethezav/gitleaks Docker image where it's on PATH; locally a dev
# may have it via brew. Fail loudly if missing — we will NOT skip the
# gate just because gitleaks isn't installed.
if ! command -v gitleaks >/dev/null 2>&1; then
  echo "ERROR: gitleaks not on PATH. Install via brew install gitleaks (macOS)," >&2
  echo "       apt-get install gitleaks (Debian), or use the zricethezav/gitleaks" >&2
  echo "       Docker image in CI. Refusing to skip secrets scan." >&2
  exit 80
fi

GITLEAKS_VERSION="$(gitleaks version 2>/dev/null || echo unknown)"
echo "secrets-scan: using gitleaks ${GITLEAKS_VERSION}"

MODE="${GITLEAKS_SOURCE_MODE:-git}"

# --redact replaces detected secrets with REDACTED in stdout so the CI
# log isn't itself a leak. -v emits one line per finding so reviewers can
# see what failed without re-running.
case "${MODE}" in
  git)
    echo "secrets-scan: scanning git history (use GITLEAKS_SOURCE_MODE=files for working-tree only)"
    gitleaks detect --source="${REPO_ROOT}" --redact -v --no-banner
    ;;
  files)
    echo "secrets-scan: scanning working tree only (no git history)"
    gitleaks detect --source="${REPO_ROOT}" --no-git --redact -v --no-banner
    ;;
  *)
    echo "ERROR: GITLEAKS_SOURCE_MODE='${MODE}' invalid; use 'git' or 'files'" >&2
    exit 81
    ;;
esac

echo "secrets-scan: no secrets detected"
