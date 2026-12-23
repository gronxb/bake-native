#!/bin/sh
# What a root does while something else moves it, for #735, on an existing apksim instance:
#
#   BAKE_HERMES_ARTIFACTS=… ANDROID_NDK_ROOT=… sh probes/735/moves.sh <apksim name> [output folder]
#
# main-0.png  bottom sheet, bottom sheet with mount(), Compose offset slide
# main-1.png  AnimatedVisibility slide, graphicsLayer slide, Compose card that is pushed down
# main-2.png  Compose list, list of plain views, plain card that is pushed down
# a-0.png …   the same with the insets of #722
#
# "main" is ecc1099fd (#654), whose rules for insets are those of main. So Rust is built once.
# Run in a clean, installed worktree of this branch.
set -eu
cd "$(dirname "$0")/../.."
NAME="${1:?name of an existing apksim instance}"
OUT="${2:-$(mktemp -d)}"
MAIN=ecc1099fd
SRC=native/android/bakenative/src/main
ASSETS=native/android/bakenative-demo/src/main/assets
APK=native/android/bakenative-demo/build/outputs/apk/debug/bakenative-demo-debug.apk
APP=com.bakenative.demo
SESSION="moves-735-$$"
export ANDROID_CLI_APKSIM=1
[ -z "$(git status --porcelain)" ] || { echo "the worktree is not clean"; exit 1; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
echo "output: $OUT"

device() { agent-device "$@" --session "$SESSION" --platform android --serial "apksim:$NAME"; }
sources() {
  # Removed first: a checkout alone keeps the files that $1 does not have.
  git rm -rqf "$SRC"
  rm -rf "$SRC"
  git checkout -q "$1" -- "$SRC"
}
finish() {
  code=$?
  agent-device close --session "$SESSION" >/dev/null 2>&1 || true
  sources HEAD
  rm -rf "$ASSETS/page735"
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
measure() {
  node probes/735/count.mjs
  step "gradle-$1" sh native/android/gradlew --project-dir native/android :bakenative-demo:assembleDebug
  cp "$APK" "$OUT/$1.apk"
  step "install-$1" device install "$APP" "$OUT/$1.apk"
  for group in 0 1 2; do
    step "open-$1-$group" device open "$APP" --activity .Moves735Activity --relaunch --no-snapshot \
      --launch-args=--es --launch-args=group "--launch-args=$group" \
      --launch-args=--es --launch-args=side "--launch-args=$1"
    sleep 35
    step "shot-$1-$group" device screenshot "$OUT/$1-$group.png"
    echo "$OUT/$1-$group.png"
  done
}

step bundle node packages/cli/dist/bake.js build --root probes/735/page --target android
mkdir -p "$ASSETS/page735"
cp -R probes/735/page/dist/android/. "$ASSETS/page735/"
[ -f "$ASSETS/page735/frame.baked" ] || { echo "the page has no baked first screen"; exit 1; }
step rust sh native/android/bakenative/build-rust.sh

sources "$MAIN"
measure main
sources HEAD
measure a
echo "done: every sheet must begin with DONE"
