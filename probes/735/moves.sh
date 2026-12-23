#!/bin/sh
# What a root does while something else moves it, for #735:
#
#   BAKE_HERMES_ARTIFACTS=… ANDROID_NDK_ROOT=… sh probes/735/moves.sh <apksim name> [output folder]
#   BAKE_HERMES_ARTIFACTS=… ANDROID_NDK_ROOT=… sh probes/735/moves.sh emulator-5554 [output folder]
#
# On apksim, all sheets of a side at the same time, each in an instance of its own:
# fix-0.png      bottom sheet, bottom sheet with mount(), Compose offset slide
# fix-1.png      AnimatedVisibility slide, graphicsLayer slide, Compose card that is pushed down
# fix-2.png      Compose list, list of plain views, plain card that is pushed down
# fix-first.png  the insets in the first pictures of a card, in eight hosts, and the commits of a
#                sheet that is resized in 20 frames
#
# On an emulator, which has a real keyboard:
# fix-3.png      the keyboard: opened on a sheet at rest, with its slide, and with two slow slides
#
# SIDES="old fix" SHEETS=first sh probes/735/moves.sh <name>   some sides and sheets only
#
# Sides: main; a, with the insets of #722; old, the change for #735 before it checked a place before
# the draw; twice, the one that read the bars in the layout and again before the draw; fix, the change
# for #735;
# before, the change for #735 without the space for a sheet that ends below the window.
#
# "main" is ecc1099fd (#654), whose rules for insets are those of main. So Rust is built once.
# A sheet without system bars, with a FAULT or without DONE ends this script with an error.
#
# Run in a clean, installed worktree of this branch.
set -eu
cd "$(dirname "$0")/../.."
NAME="${1:?a name for the apksim instances, or the serial of an emulator}"
OUT="${2:-$(mktemp -d)}"
MAIN=ecc1099fd
A=752223306435eaf72e96fc8a58a624f6ce929669
OLD=ac1450d0df39eb4c5e19917eda75669d0942cd4b
TWICE=384aa75b3e5dc65ae94e0aca22dfb1978f056b5b
BEFORE=43b27e7136eec83be0f9e6f0094c9d91385f653e
SRC=native/android/bakenative/src/main
ASSETS=native/android/bakenative-demo/src/main/assets
APK=native/android/bakenative-demo/build/outputs/apk/debug/bakenative-demo-debug.apk
APP=com.bakenative.demo
SESSION="moves-735-$$"
SIDES="${SIDES:-fix}"
case "$NAME" in
  emulator-* | *:*) EMULATOR=1 SHEETS="${SHEETS:-3}" ;;
  *) EMULATOR="" SHEETS="${SHEETS:-0 1 2 first}" ;;
esac
. probes/apksim-sheet.sh
[ -z "$(git status --porcelain)" ] || { echo "the worktree is not clean"; exit 1; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
echo "output: $OUT"

device() { agent-device "$@" --session "$SESSION" --platform android --serial "$NAME"; }
sources() {
  # Removed first: a checkout alone keeps the files that $1 does not have.
  git rm -rqf "$SRC"
  rm -rf "$SRC"
  git checkout -q "$1" -- "$SRC"
}
finish() {
  code=$?
  if [ -n "$EMULATOR" ]; then agent-device close --session "$SESSION" >/dev/null 2>&1 || true; fi
  apksim_quit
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
activity_of() { if [ "$1" = first ]; then echo First735Activity; else echo Moves735Activity; fi; }
on_emulator() {
  step "install-$1" device install "$APP" "$OUT/$1.apk"
  step "start-$1" device open "$APP" --activity .Moves735Activity --relaunch --no-snapshot
  for sheet in $SHEETS; do
    step "clear-$1-$sheet" device logs clear --restart
    step "open-$1-$sheet" device open "$APP" --activity ".$(activity_of "$sheet")" --relaunch --no-snapshot \
      --launch-args=--es --launch-args=group "--launch-args=$sheet" \
      --launch-args=--es --launch-args=side "--launch-args=$1"
    sleep 60
    step "shot-$1-$sheet" device screenshot "$OUT/$1-$sheet.png"
    echo "$OUT/$1-$sheet.png"
    verdict "$1-$sheet"
  done
}
on_apksim() {
  running=""
  for sheet in $SHEETS; do
    APKSIM_INSTANCES="$APKSIM_INSTANCES $NAME-$1-$sheet"
    apksim_sheet "$NAME-$1-$sheet" "$OUT/$1.apk" "$APP/.$(activity_of "$sheet")" "$OUT/$1-$sheet" 70 \
      --es group "$sheet" --es side "$1" &
    running="$running $!"
  done
  failed=""
  for sheet in $running; do wait "$sheet" || failed=1; done
  [ -z "$failed" ] || exit 1
}
measure() {
  node probes/735/count.mjs
  step "gradle-$1" sh native/android/gradlew --project-dir native/android :bakenative-demo:assembleDebug
  cp "$APK" "$OUT/$1.apk"
  if [ -n "$EMULATOR" ]; then on_emulator "$1"; else on_apksim "$1"; fi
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
    old) sources "$OLD" ;;
    twice) sources "$TWICE" ;;
    before) sources "$BEFORE" ;;
    fix) sources HEAD ;;
    *) echo "unknown side $side"; exit 1 ;;
  esac
  measure "$side"
done
echo "done: every sheet must begin with DONE"
