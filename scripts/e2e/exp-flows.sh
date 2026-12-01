#!/usr/bin/env bash
# Experiment (not for master): two flows, three times each, on the CI emulator. Called by
# android-run-flows.sh when EXP_FLOWS is set. It only collects: a red run is counted, the script
# ends with 0. exp-flows-report.mjs prints only numbers it parsed (the job log is public).
set -uo pipefail
mkdir -p exp-flows
for r in 1 2 3; do
  for flow in $EXP_FLOWS; do
    rc=0
    adb logcat -c || true
    timeout -k 10 200 maestro test -e APP_ID="$APP_ID" "e2e/flows/$flow.yaml" > "exp-flows/$flow-$r.maestro" 2>&1 || rc=$?
    adb logcat -d -v time > "exp-flows/$flow-$r.logcat" 2> /dev/null || true
    timeout -k 10 60 maestro hierarchy > "exp-flows/$flow-$r.hierarchy" 2> /dev/null || true
    node scripts/e2e/exp-flows-report.mjs exp-flows "$flow" "$r" "$rc" || echo "the report failed"
  done
done
exit 0
