# Sourced by the probe scripts. Shows one activity of a demo APK on apksim, with system bars, until it
# logs DONE, and takes its picture. Sheets with other instance names can run side by side.
#
#   apksim_sheet <instance> <apk> <activity> <output without suffix> <seconds> [extras of the app]
#
# LIVE=1 is for a screen that logs no DONE: its picture is taken after <seconds>.
#
# Writes <output>.log and <output>.png. Fails on FAULT, without DONE, and without system bars.
export ANDROID_CLI_APKSIM=1
APKSIM_INSTANCES=""
apksim() { "${ANDROID_CLI:-$HOME/.local/bin/android}" apksim -- "$@"; }
apksim_quit() {
  for instance in $APKSIM_INSTANCES; do apksim ctl "$instance" quit >/dev/null 2>&1 || true; done
}
apksim_sheet() {
  as_name="$1" as_apk="$2" as_activity="$3" as_out="$4" as_seconds="$5"
  shift 5
  apksim "$as_apk" --instance "$as_name" --fresh --headless --system-bars --timeout "$((as_seconds + 20))" \
    --activity "$as_activity" -- "$@" >"$as_out.log" 2>&1 &
  as_run=$!
  as_left="$as_seconds"
  while [ "$as_left" -gt 0 ] && ! grep -qw "DONE" "$as_out.log" && kill -0 "$as_run" 2>/dev/null; do
    sleep 1
    as_left=$((as_left - 1))
  done
  # The last sheet logs DONE when it is laid out; its picture is drawn right after.
  sleep 2
  as_error=""
  apksim screenshot "$as_name" "$as_out.png" >>"$as_out.log" 2>&1 || as_error="no picture"
  apksim ctl "$as_name" quit >/dev/null 2>&1 || true
  wait "$as_run" || true
  grep -q "system bars on screen: StatusBar" "$as_out.log" || as_error="no system bars"
  [ -n "${LIVE:-}" ] || grep -qw "DONE" "$as_out.log" || as_error="no DONE"
  if grep -w "FAULT" "$as_out.log"; then as_error="FAULT"; fi
  if [ -n "$as_error" ]; then
    echo "FAILED, $as_error: see $as_out.log"
    return 1
  fi
  echo "$as_out.png"
}
