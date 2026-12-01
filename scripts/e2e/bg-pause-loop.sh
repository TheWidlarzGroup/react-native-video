#!/usr/bin/env bash
# Experiment (not for master): smoke-background-pause again and again on the CI emulator, to see
# why it goes red on RN 0.87. Called by android-run-flows.sh when BG_LOOP is set. It only
# collects: a red run is counted, the script ends with 0. bg-pause-report.mjs prints one line per
# run, then the table; only fields it knows are printed (the job log is public).
#
# Per run: the app's panel (Maestro's hierarchy), the system's pause and resume of the activity
# (events log), what the audio system heard from the player (dumpsys audio), the app's pid.
set -uo pipefail

RUNS=${BG_LOOP:-25}
DEADLINE=${BG_LOOP_SECONDS:-1900}
OUT=${BG_LOOP_OUT:-bg-loop}
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
started=$SECONDS

adb logcat -G 16M > /dev/null 2>&1 || true
for i in $(seq 1 "$RUNS"); do
  if [ $((SECONDS - started)) -ge "$DEADLINE" ]; then
    echo "stopped before run $i: ${DEADLINE} s are up"
    break
  fi
  n=$(printf '%02d' "$i")
  adb logcat -c > /dev/null 2>&1 || true
  adb logcat -b events -c > /dev/null 2>&1 || true
  adb logcat -b crash -c > /dev/null 2>&1 || true
  rc=0
  timeout -k 10 170 maestro test -e APP_ID="$APP_ID" e2e/flows/smoke-background-pause.yaml \
    > "$OUT/$n.maestro" 2>&1 || rc=$?
  echo "$rc" > "$OUT/$n.rc"
  adb shell pidof "$APP_ID" 2> /dev/null | tr -d '\r' > "$OUT/$n.pid" || true
  timeout -k 10 60 maestro hierarchy > "$OUT/$n.hierarchy" 2> /dev/null || true
  adb logcat -b events -d -v threadtime -v UTC 2> /dev/null | tr -d '\r' \
    | grep -E 'wm_on_(paused|resume|stop|destroy|create|restart)_called|am_(un)?freeze|am_proc_(start|died|bound)|am_kill|am_crash|am_anr' \
    > "$OUT/$n.events" || true
  # The control leg's library says so on every pause of the activity.
  adb logcat -d -s VideoManager:W 2> /dev/null | grep -c 'BG_NO_PAUSE: not pausing' > "$OUT/$n.nopause" || true
  adb logcat -b crash -d -v time 2> /dev/null | tr -d '\r' > "$OUT/$n.crash" || true
  adb shell dumpsys audio 2> /dev/null | tr -d '\r' \
    | grep -E 'piid:[0-9]+' > "$OUT/$n.audio" || true
  node "$HERE/bg-pause-report.mjs" run "$OUT" "$n" || echo "run $n: the report failed"
done
node "$HERE/bg-pause-report.mjs" table "$OUT" || echo "the table failed"
exit 0
