#!/bin/sh
# Pictures for #722, on an existing apksim instance:
#
#   BAKE_HERMES_ARTIFACTS=… ANDROID_NDK_ROOT=… sh probes/404/pictures.sh <apksim name> [output folder]
#
# first-load.png     the first screen at a known size and at the root's own size, and the difference
# height.png         cards without a height at first: wrap_content in a scroll view, a host that sets
#                    the height from the content, and GONE at first; against a known size
# header-after.png   top and bottom of a page with its own header at four places, and after
#                    the platform action bar went away and came back, with the insets of #722
# header-before.png  the same with the sources before them
# live-*.png         one of those cases as the device shows it, with its real status bar
#
# Run in a clean, installed worktree of this branch. Rust is built once, the app twice.
set -eu
cd "$(dirname "$0")/../.."
NAME="${1:?name of an existing apksim instance}"
OUT="${2:-$(mktemp -d)}"
BEFORE=e605d17484ef6ae0d90309ea30180ed9897af7a6
SRC=native/android/bakenative/src/main
ASSETS=native/android/bakenative-demo/src/main/assets
APK=native/android/bakenative-demo/build/outputs/apk/debug/bakenative-demo-debug.apk
APP=com.bakenative.demo
SESSION="pictures-404-$$"
export ANDROID_CLI_APKSIM=1
[ -z "$(git status --porcelain)" ] || { echo "the worktree is not clean"; exit 1; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
echo "output: $OUT"

device() { agent-device "$@" --session "$SESSION" --platform android --serial "apksim:$NAME"; }
finish() {
  code=$?
  agent-device close --session "$SESSION" >/dev/null 2>&1 || true
  git checkout -q HEAD -- "$SRC"
  rm -rf "$ASSETS/first-load" "$ASSETS/header"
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
# show <picture> <seconds> <am start arguments…>
show() {
  picture="$1"
  seconds="$2"
  shift 2
  for arg in "$@"; do set -- "$@" "--launch-args=$arg"; shift; done
  step "open-$picture" device open "$APP" --activity .Pictures404Activity --relaunch --no-snapshot "$@"
  step "clear-$picture" device logs clear --restart
  sleep "$seconds"
  step "shot-$picture" device screenshot "$OUT/$picture.png"
  echo "$OUT/$picture.png"
  # A live picture has no sheet and logs no DONE.
  step "log-$picture" device logs read 1000
  if grep -w FAULT "$OUT/log-$picture.log"; then echo "FAULT in $picture"; exit 1; fi
  case "$picture" in live-*) return ;; esac
  grep "DONE" "$OUT/log-$picture.log" || { echo "$picture is not done, see $OUT/log-$picture.log"; exit 1; }
}
app() {
  step "gradle-$1" sh native/android/gradlew --project-dir native/android :bakenative-demo:assembleDebug
  cp "$APK" "$OUT/$1.apk"
  step "install-$1" device install "$APP" "$OUT/$1.apk"
}

for page in first-load header; do
  step "bundle-$page" node packages/cli/dist/bake.js build --root "probes/404/$page" --target android
  mkdir -p "$ASSETS/$page"
  cp -R "probes/404/$page/dist/android/." "$ASSETS/$page/"
  [ -f "$ASSETS/$page/frame.baked" ] || { echo "$page has no baked first screen"; exit 1; }
done
step rust sh native/android/bakenative/build-rust.sh

app after
show first-load 45 --es page first-load
show height 45 --es page height
show header-after 45 --es page header --es side after
show live-after 10 --es page header --es only 1

git checkout "$BEFORE" -- "$SRC"
app before
show header-before 45 --es page header --es side before
show live-before 10 --es page header --es only 1
echo "done: every sheet must begin with DONE"
