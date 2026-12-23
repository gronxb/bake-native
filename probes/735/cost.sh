#!/bin/sh
# What the draw listener of #735 costs in every frame, on a real device or an emulator:
#
#   BAKE_HERMES_ARTIFACTS=… ANDROID_NDK_ROOT=… sh probes/735/cost.sh <serial> [output folder]
#
# cost.png  ns for one root with 20 parents, ns for 10 such roots in one window, bytes per call
#
# A release build, because a debuggable app runs its code much slower. Rust is built once.
# Run in a clean, installed worktree of this branch.
set -eu
cd "$(dirname "$0")/../.."
SERIAL="${1:?serial of a device}"
OUT="${2:-$(mktemp -d)}"
SRC=native/android/bakenative/src/main
APK=native/android/bakenative-demo/build/outputs/apk/release/bakenative-demo-release.apk
APP=com.bakenative.demo
SESSION="cost-735-$$"
[ -z "$(git status --porcelain)" ] || { echo "the worktree is not clean"; exit 1; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
echo "output: $OUT"

device() { agent-device "$@" --session "$SESSION" --platform android --serial "$SERIAL"; }
finish() {
  code=$?
  agent-device close --session "$SESSION" >/dev/null 2>&1 || true
  rm -f "$SRC/kotlin/com/bakenative/Probe735.kt"
  git checkout -q HEAD -- "$SRC"
  exit $code
}
trap finish EXIT
trap 'exit 1' INT TERM
step() {
  log="$OUT/$1.log"
  shift
  "$@" >"$log" 2>&1 || { tail -n 60 "$log"; echo "FAILED, see $log"; exit 1; }
}

step rust sh native/android/bakenative/build-rust.sh
node probes/735/count.mjs
step gradle sh native/android/gradlew --project-dir native/android :bakenative-demo:assembleRelease
step install device install "$APP" "$APK"
step open device open "$APP" --activity .Cost735Activity --relaunch --no-snapshot
step logs device logs start
sleep 15
step shot device screenshot "$OUT/cost.png"
step result device logs read 1000
grep Cost735 "$OUT/result.log" || true
if grep -w FAULT "$OUT/result.log"; then exit 1; fi
grep -q "DONE" "$OUT/result.log" || { echo "not done, see $OUT/result.log"; exit 1; }
echo "$OUT/cost.png"
