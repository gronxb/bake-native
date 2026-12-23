#!/bin/sh
# Is a root freed that nobody holds, while its page runs a timer? The question of the trial for #739:
#
#   BAKE_HERMES_ARTIFACTS=… ANDROID_NDK_ROOT=… sh probes/739/freed.sh <apksim name> [output folder]
#
# freed.png  two controls, the answer, and 60 closings with and without destroy(), three times each
# freed.log  also the "HOLDER" lines: for the first round of a side that keeps a root for 5 s more, the way
#            from a GC root to each root view, out of a heap dump
#
# apksim need not run the collector of a phone. If a control is a FAULT there, or before the answer
# is used, run it on an emulator or a phone:  SERIAL=emulator-5554 sh probes/739/freed.sh x
#
# Run in a clean, installed worktree of this branch.
set -eu
cd "$(dirname "$0")/../.."
NAME="${1:?a name for the apksim instance}"
OUT="${2:-$(mktemp -d)}"
ASSETS=native/android/bakenative-demo/src/main/assets
APK=native/android/bakenative-demo/build/outputs/apk/debug/bakenative-demo-debug.apk
APP=com.bakenative.demo
SESSION="freed-739-$$"
. probes/apksim-sheet.sh
[ -z "$(git status --porcelain)" ] || { echo "the worktree is not clean"; exit 1; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
echo "output: $OUT"

device() { agent-device "$@" --session "$SESSION" --platform android --serial "$SERIAL"; }
finish() {
  code=$?
  apksim_quit
  if [ -n "${SERIAL:-}" ]; then agent-device close --session "$SESSION" >/dev/null 2>&1 || true; fi
  rm -rf "$ASSETS/page739"
  rmdir "$ASSETS" 2>/dev/null || true
  exit $code
}
trap finish EXIT
trap 'exit 1' INT TERM
step() {
  log="$OUT/$1.log"
  shift
  "$@" >"$log" 2>&1 || { tail -n 60 "$log"; echo "FAILED, see $log"; exit 1; }
}

step bundle node packages/cli/dist/bake.js build --root probes/739/page --target android
mkdir -p "$ASSETS/page739"
cp -R probes/739/page/dist/android/. "$ASSETS/page739/"
[ -f "$ASSETS/page739/frame.baked" ] || { echo "the page has no baked first screen"; exit 1; }
step rust sh native/android/bakenative/build-rust.sh
step gradle sh native/android/gradlew --project-dir native/android :bakenative-demo:assembleDebug
cp "$APK" "$OUT/freed.apk"
if [ -z "${SERIAL:-}" ]; then
  APKSIM_INSTANCES="$NAME"
  apksim_sheet "$NAME" "$OUT/freed.apk" "$APP/.Freed739Activity" "$OUT/freed" 300
else
  step install device install "$APP" "$OUT/freed.apk"
  step start device open "$APP" --activity .Freed739Activity --relaunch --no-snapshot
  step logs device logs clear --restart
  step open device open "$APP" --activity .Freed739Activity --relaunch --no-snapshot
  sleep 240
  step shot device screenshot "$OUT/freed.png"
  step freed device logs read 2000
fi
grep "Freed739" "$OUT/freed.log" || true
if grep "Freed739" "$OUT/freed.log" | grep -w FAULT; then exit 1; fi
grep "Freed739" "$OUT/freed.log" | grep -qw DONE || { echo "not done, see $OUT/freed.log"; exit 1; }
