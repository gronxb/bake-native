#!/bin/sh
# What a root does while something else moves it, for #735, on an existing apksim instance:
#
#   BAKE_HERMES_ARTIFACTS=… ANDROID_NDK_ROOT=… sh probes/735/moves.sh <apksim name> [output folder]
#
# main-0.png  bottom sheet, bottom sheet with mount(), Compose offset slide
# main-1.png  AnimatedVisibility slide, graphicsLayer slide, Compose card that is pushed down
# main-2.png  Compose list, list of plain views, plain card that is pushed down
# a-0.png …   the same with the insets of #722
# fix-0.png … the same with the change for #735
#
# main-3.png  the keyboard: opened on a sheet at rest, with its slide, and with two slow slides
#
# SIDES=a SHEETS=3 sh probes/735/moves.sh <apksim name>   only the keyboard, one build
#
# "main" is ecc1099fd (#654), whose rules for insets are those of main. So Rust is built once.
# The instance must run with system bars (`--system-bars`): without them the app says FAULT, and this
# script ends with an error.
#
# Run in a clean, installed worktree of this branch.
set -eu
cd "$(dirname "$0")/../.."
NAME="${1:?name of an existing apksim instance}"
OUT="${2:-$(mktemp -d)}"
MAIN=ecc1099fd
A=752223306435eaf72e96fc8a58a624f6ce929669
SRC=native/android/bakenative/src/main
ASSETS=native/android/bakenative-demo/src/main/assets
APK=native/android/bakenative-demo/build/outputs/apk/debug/bakenative-demo-debug.apk
APP=com.bakenative.demo
SESSION="moves-735-$$"
SIDES="${SIDES:-fix}"
SHEETS="${SHEETS:-0 1 2 3}"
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
  rm -rf "$ASSETS/page735" "$ASSETS/keyboard735"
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
# The app logs what its sheet shows. A sheet with a fault, or one that never came, is no result.
verdict() {
  step "log-$1" device logs read 1000
  if grep -w FAULT "$OUT/log-$1.log"; then echo "FAULT in $1"; exit 1; fi
  grep -q "DONE" "$OUT/log-$1.log" || { echo "$1 is not done, see $OUT/log-$1.log"; exit 1; }
}
measure() {
  node probes/735/count.mjs
  step "gradle-$1" sh native/android/gradlew --project-dir native/android :bakenative-demo:assembleDebug
  cp "$APK" "$OUT/$1.apk"
  step "install-$1" device install "$APP" "$OUT/$1.apk"
  step "start-$1" device open "$APP" --activity .Moves735Activity --relaunch --no-snapshot
  for group in $SHEETS; do
    step "clear-$1-$group" device logs clear --restart
    step "open-$1-$group" device open "$APP" --activity .Moves735Activity --relaunch --no-snapshot \
      --launch-args=--es --launch-args=group "--launch-args=$group" \
      --launch-args=--es --launch-args=side "--launch-args=$1"
    sleep 35
    step "shot-$1-$group" device screenshot "$OUT/$1-$group.png"
    echo "$OUT/$1-$group.png"
    verdict "$1-$group"
  done
}

for page in page keyboard; do
  step "bundle-$page" node packages/cli/dist/bake.js build --root "probes/735/$page" --target android
  mkdir -p "$ASSETS/${page}735"
  cp -R "probes/735/$page/dist/android/." "$ASSETS/${page}735/"
  [ -f "$ASSETS/${page}735/frame.baked" ] || { echo "$page has no baked first screen"; exit 1; }
done
step rust sh native/android/bakenative/build-rust.sh

for side in $SIDES; do
  case "$side" in
    main) sources "$MAIN" ;;
    a) sources "$A" ;;
    fix) sources HEAD ;;
    *) echo "unknown side $side"; exit 1 ;;
  esac
  measure "$side"
done
echo "done: every sheet must begin with DONE"
