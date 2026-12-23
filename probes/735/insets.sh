#!/bin/sh
# Which insets a view in a Compose list gets, and which its window reports, for #735:
#
#   sh probes/735/insets.sh <apksim name> [output folder]
#
# Builds the demo app only: the screen has no page, so it needs neither Rust nor Hermes.
# Passes with two lines "RESULT at …" and DONE. A FAULT, or no system bars, ends it with an error.
set -eu
cd "$(dirname "$0")/../.."
NAME="${1:?a name for the apksim instance}"
OUT="${2:-$(mktemp -d)}"
mkdir -p "$OUT"
. probes/apksim-sheet.sh
trap apksim_quit EXIT
trap 'exit 1' INT TERM
APKSIM_INSTANCES="$NAME"
sh native/android/gradlew --project-dir native/android :bakenative-demo:assembleDebug >"$OUT/gradle.log" 2>&1 ||
  { tail -n 40 "$OUT/gradle.log"; exit 1; }
apksim_sheet "$NAME" native/android/bakenative-demo/build/outputs/apk/debug/bakenative-demo-debug.apk \
  com.bakenative.demo/.Insets735Activity "$OUT/insets" 30
grep "Insets735" "$OUT/insets.log"
[ "$(grep -c "RESULT at" "$OUT/insets.log")" = 2 ] || { echo "FAILED, not two results"; exit 1; }
echo PASSED
