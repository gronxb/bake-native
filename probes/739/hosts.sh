#!/bin/sh
# What a root does when its host takes it out of the window and puts it back, for #739, on an
# existing apksim instance:
#
#   BAKE_HERMES_ARTIFACTS=… ANDROID_NDK_ROOT=… sh probes/739/hosts.sh <apksim name> [output folder]
#
# hosts.png  remove + add, RecyclerView, LazyColumn with onReset, ViewPager2: before, away, back,
#            and after one more tap, each with what JavaScript and the text field hold
#
# Red on unchanged main. Run in a clean, installed worktree of this branch.
set -eu
cd "$(dirname "$0")/../.."
NAME="${1:?name of an existing apksim instance}"
OUT="${2:-$(mktemp -d)}"
ASSETS=native/android/bakenative-demo/src/main/assets
APK=native/android/bakenative-demo/build/outputs/apk/debug/bakenative-demo-debug.apk
APP=com.bakenative.demo
SESSION="hosts-739-$$"
export ANDROID_CLI_APKSIM=1
[ -z "$(git status --porcelain)" ] || { echo "the worktree is not clean"; exit 1; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
echo "output: $OUT"

device() { agent-device "$@" --session "$SESSION" --platform android --serial "apksim:$NAME"; }
finish() {
  code=$?
  agent-device close --session "$SESSION" >/dev/null 2>&1 || true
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
cp "$APK" "$OUT/hosts.apk"
step install device install "$APP" "$OUT/hosts.apk"
step open device open "$APP" --activity .Hosts739Activity --relaunch --no-snapshot
step logs device logs start
sleep 50
step shot device screenshot "$OUT/hosts.png"
echo "$OUT/hosts.png"
step result device logs read 1000
if grep -w FAULT "$OUT/result.log"; then echo "FAULT: the probe itself went wrong"; exit 1; fi
grep "DONE" "$OUT/result.log" || { echo "no DONE: the app stopped, see $OUT/result.log"; exit 1; }
