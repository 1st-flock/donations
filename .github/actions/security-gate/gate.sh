#!/bin/sh
# The security gate, verbatim from the GitLab .security-gate job (.gitlab-ci.yml).
# GitLab's analyzers only REPORT: their jobs exit 0 whatever they find. This
# reads their reports and fails on findings, which is what turns a finding
# into a blocked deploy. A missing, empty or failed report fails as well.
#
# Environment:
#   GATE_REPORTS    space-separated <report.json>=<policy>, policy any|medium
#   GATE_ALLOWLIST  optional vulnerability-allowlist.yml to apply
# jq programs are single-quoted on purpose; report paths split on purpose.
# shellcheck disable=SC2016,SC2046
set -eu
fail=0
# GATE_ALLOWLIST names a vulnerability-allowlist.yml to apply, with the
# container analyzer's own matching rule: a CVE in generalallowlist is
# approved everywhere; one under images.<key> is approved where the
# scanned image name contains <key>. The analyzer applies this file
# itself only on Ultimate, so on this tier the gate has to.
echo '{}' > .gate-allowlist.json
if [ -n "${GATE_ALLOWLIST:-}" ] && [ -f "${GATE_ALLOWLIST}" ]; then
  yq -o=json '. // {}' "${GATE_ALLOWLIST}" > .gate-allowlist.raw.json
  echo "applying ${GATE_ALLOWLIST}"
  # An entry whose reason says "expires YYYY-MM-DD" approves nothing
  # after that day (UTC): an interim acceptance lapses on its own and
  # the finding blocks again until someone re-decides it.
  today=$(date -u +%F)
  expiry='def expiry: ([tostring | match("expires ([0-9]{4}-[0-9]{2}-[0-9]{2})").captures[0].string][0] // "9999-12-31");
          def live: with_entries(select(.value | expiry >= $t));'
  jq -r --arg t "${today}" "${expiry}"'
    (.generalallowlist // {} | to_entries[] | select(.value | expiry < $t) | "EXPIRED allowlist entry: generalallowlist \(.key)"),
    (.images // {} | to_entries[] | .key as $k | .value // {} | to_entries[] | select(.value | expiry < $t) | "EXPIRED allowlist entry: \($k) \(.key)")' \
    .gate-allowlist.raw.json
  jq --arg t "${today}" "${expiry}"'
    .generalallowlist = (.generalallowlist // {} | live) | .images = (.images // {} | map_values(. // {} | live))' \
    .gate-allowlist.raw.json > .gate-allowlist.json
fi
approved_def='
  def cve: [.identifiers[]? | select((.type // "") | ascii_downcase == "cve") | .value][0];
  def img: (.location.image // "") | sub("\\s.*"; "");
  def approved($a): cve as $c | img as $i | $c != null and (
      (($a.generalallowlist // {}) | has($c))
      or ([($a.images // {}) | to_entries[] | select(.key as $k | $i | contains($k))][0].value // {} | has($c)));'
for spec in ${GATE_REPORTS}; do
  report=${spec%%=*}
  policy=${spec#*=}
  if [ ! -s "${report}" ]; then
    echo "FAIL ${report}: missing or empty. A scanner that produced no report has not passed."
    fail=1
    continue
  fi
  status=$(jq -r '.scan.status // "absent"' "${report}")
  scanner=$(jq -r '.scan.scanner.name // "unknown scanner"' "${report}")
  total=$(jq '.vulnerabilities | length' "${report}")
  echo "== ${report} (${scanner}): scan ${status}, ${total} finding(s)"
  if [ "${status}" != "success" ]; then
    echo "FAIL ${report}: the scan did not complete (status ${status})."
    fail=1
  fi
  jq -r --slurpfile a .gate-allowlist.json "${approved_def}"' .vulnerabilities[] | [
      (if approved($a[0]) then "APPROVED " else "" end) + .severity,
      (.identifiers[0].value // .id),
      ((.location.file // .location.image // "-") + (if .location.start_line then ":" + (.location.start_line|tostring) else "" end)),
      ((.location.dependency.package.name // "") + (if .location.dependency.version then "@" + .location.dependency.version else "" end)),
      (.name // .message // .description // "" | .[0:120])
    ] | @tsv' "${report}" | sort | sed 's/^/    /'
  case "${policy}" in
    any)    sel='true' ;;
    medium) sel='(.severity != "Low" and .severity != "Info")' ;;
    *)      echo "FAIL ${report}: unknown policy ${policy}"; fail=1; continue ;;
  esac
  blocking=$(jq --slurpfile a .gate-allowlist.json "${approved_def} [.vulnerabilities[] | select(${sel}) | select(approved(\$a[0]) | not)] | length" "${report}")
  if [ "${blocking}" -gt 0 ]; then
    echo "FAIL ${report}: ${blocking} finding(s) at or above the gate (${policy}). Fix each one, or"
    echo "     record it with its reason and date in the scanner's own ignore file."
    fail=1
  fi
done
# An allowlist entry for an image scanned here that matched nothing is
# stale: the fix landed. Said so it gets removed; it does not fail.
if [ "$(jq '.images // {} | length' .gate-allowlist.json)" -gt 0 ]; then
  jq -r -n --slurpfile a .gate-allowlist.json '
    [inputs | .vulnerabilities[]?] as $v
    | ($a[0].images // {}) | to_entries[] | .key as $k
    | [$v[] | select((.location.image // "") | contains($k))] as $mine
    | select($mine | length > 0)
    | (.value // {}) | keys[] as $c
    | select([$mine[] | .identifiers[]? | select(.value == $c)] | length == 0)
    | "STALE allowlist entry: \($k) \($c) matched no finding; remove it"' \
    $(for spec in ${GATE_REPORTS}; do r=${spec%%=*}; [ -s "$r" ] && echo "$r"; done) < /dev/null
fi
exit "${fail}"
