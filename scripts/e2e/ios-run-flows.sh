#!/usr/bin/env bash
# Warms up and runs the iOS flows on every simulator in SIM_UDIDS. With one, this is a plain
# `maestro test e2e/flows/`. With more, each simulator gets its own Maestro process, fixture
# server and every n-th flow by name; `maestro --shard-split` is no option, because the deep
# links go through the fixture server, which has to know which simulator it serves.
#
# env: SIM_UDIDS (space-separated), APP_ID, TAGS (Maestro tag flags)
# The first fixture server (port 8090) is started by the e2e-setup action.
# Output: e2e-report.xml, maestro-debug/ (maestro-debug/shard-N with more than one).
# Runs under macOS's bash 3.2.
set -euo pipefail

: "${SIM_UDIDS:?}" "${APP_ID:?}"
TAGS="${TAGS:-}"
BASE_PORT=8090
# shellcheck disable=SC2206 # a list of UDIDs, word-splitting is the point
UDIDS=($SIM_UDIDS)
COUNT=${#UDIDS[@]}
SERVERS=()
rm -rf e2e/flows-shard-* e2e-report.xml e2e-report-*.xml maestro-debug

cleanup() {
  if [ "${#SERVERS[@]}" -gt 0 ]; then kill "${SERVERS[@]}" 2>/dev/null || true; fi
  rm -rf e2e/flows-shard-*
}
trap cleanup EXIT

wait_for_server() {
  for _ in $(seq 1 30); do
    if curl -sf "http://localhost:$1/short.mp4" -o /dev/null; then return 0; fi
    sleep 1
  done
  echo "::error::fixture server on port $1 did not come up" >&2
  return 1
}

# run_shard <udid> <port> <flows dir> <report> <debug dir>
run_shard() {
  # Warms the first launch and the Maestro driver, see ios-approve-open-link.yaml. Not fatal.
  maestro --udid "$1" test -e APP_ID="$APP_ID" -e SIM_UDID="$1" -e FIXTURE_PORT="$2" \
    e2e/warmup/ios-approve-open-link.yaml || echo "warm-up flow did not pass on $1 (non-fatal)"
  # shellcheck disable=SC2086 # $TAGS is a list of flags and must word-split
  maestro --udid "$1" test -e APP_ID="$APP_ID" -e SIM_UDID="$1" -e FIXTURE_PORT="$2" $TAGS \
    --format junit --output "$4" --debug-output "$PWD/$5" --flatten-debug-output "$3"
}

if [ "$COUNT" -eq 1 ]; then
  run_shard "${UDIDS[0]}" "$BASE_PORT" e2e/flows/ e2e-report.xml maestro-debug
  exit 0
fi

# Next to e2e/flows, so the flows' ../shared paths still work.
i=0
for flow in e2e/flows/*.yaml; do
  shard=$((i % COUNT + 1))
  mkdir -p "e2e/flows-shard-$shard"
  cp "$flow" "e2e/flows-shard-$shard/"
  i=$((i + 1))
done

n=2
while [ "$n" -le "$COUNT" ]; do
  port=$((BASE_PORT + n - 1))
  node e2e/fixtures/serve.mjs e2e/fixtures/media "$port" &
  SERVERS+=("$!")
  wait_for_server "$port"
  n=$((n + 1))
done

PIDS=()
REPORTS=()
n=1
while [ "$n" -le "$COUNT" ]; do
  REPORTS+=("e2e-report-$n.xml")
  run_shard "${UDIDS[$((n - 1))]}" "$((BASE_PORT + n - 1))" "e2e/flows-shard-$n/" \
    "e2e-report-$n.xml" "maestro-debug/shard-$n" > >(sed "s/^/[$n] /") 2>&1 &
  PIDS+=("$!")
  n=$((n + 1))
done

# Every process, not the last one: `wait` without arguments returns 0.
status=0
for pid in "${PIDS[@]}"; do
  wait "$pid" || status=1
done
node scripts/e2e/merge-junit.mjs e2e-report.xml "${REPORTS[@]}" || status=1
exit "$status"
