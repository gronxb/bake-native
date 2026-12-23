#!/bin/sh
# What the weak hold of #739 costs per commit and per event, against the strong one of today:
#
#   BAKE_HERMES_ARTIFACTS=… ANDROID_NDK_ROOT=… sh probes/739/cost.sh <serial> [output folder]
#
# Needs a real device, or an emulator on an idle machine. Release builds of both sides, Rust with its
# full optimization, then six launches in turn: strong, weak, strong, weak, … Prints the median of
# three launches for each row.
#
# Run in a clean, installed worktree of this branch.
set -eu
cd "$(dirname "$0")/../.."
SERIAL="${1:?serial of a device}"
OUT="${2:-$(mktemp -d)}"
STRONG=ab493319d8a36006ca936937b012b5dd8de8167f
KOTLIN=native/android/bakenative/src/main
RUST=native/rust/crates/bake-host-android
DEMO=native/android/bakenative-demo/src/main/kotlin/com/bakenative/demo/Cost739Activity.kt
ASSETS=native/android/bakenative-demo/src/main/assets
APK=native/android/bakenative-demo/build/outputs/apk/release/bakenative-demo-release.apk
APP=com.bakenative.demo
SESSION="cost-739-$$"
[ -z "$(git status --porcelain)" ] || { echo "the worktree is not clean"; exit 1; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
echo "output: $OUT"

device() { agent-device "$@" --session "$SESSION" --platform android --serial "$SERIAL"; }
sources() {
  rm -f "$KOTLIN/kotlin/com/bakenative/Probe739.kt"
  # Removed first: a checkout alone keeps the files that $1 does not have.
  git rm -rqf "$KOTLIN" "$RUST/src"
  git checkout -q "$1" -- "$KOTLIN" "$RUST/src"
}
finish() {
  code=$?
  agent-device close --session "$SESSION" >/dev/null 2>&1 || true
  sources HEAD
  rm -f "$DEMO"
  rm -rf "$ASSETS/cost739"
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

step bundle node packages/cli/dist/bake.js build --root probes/739/cost --target android
mkdir -p "$ASSETS/cost739"
cp -R probes/739/cost/dist/android/. "$ASSETS/cost739/"
[ -f "$ASSETS/cost739/frame.baked" ] || { echo "the page has no baked first screen"; exit 1; }
cp probes/739/Cost739Activity.kt "$DEMO"
for side in strong weak; do
  if [ "$side" = strong ]; then sources "$STRONG"; else sources HEAD; fi
  cp probes/739/Probe739.kt "$KOTLIN/kotlin/com/bakenative/Probe739.kt"
  step "rust-$side" sh native/android/bakenative/build-rust.sh
  step "gradle-$side" sh native/android/gradlew --project-dir native/android :bakenative-demo:assembleRelease
  cp "$APK" "$OUT/$side.apk"
done
for run in 1 2 3; do
  for side in strong weak; do
    step "install-$side-$run" device install "$APP" "$OUT/$side.apk"
    step "start-$side-$run" device open "$APP" --activity .Cost739Activity --relaunch --no-snapshot
    step "clear-$side-$run" device logs clear --restart
    step "open-$side-$run" device open "$APP" --activity .Cost739Activity --relaunch --no-snapshot
    sleep 12
    step "$side-$run" device logs read 1000
    if grep Cost739 "$OUT/$side-$run.log" | grep -w FAULT; then exit 1; fi
    grep Cost739 "$OUT/$side-$run.log" | grep -qw DONE || { echo "not done, see $OUT/$side-$run.log"; exit 1; }
  done
done
for row in commit-without-change event-without-listener event-that-moves-20-views; do
  for side in strong weak; do
    all=$(sed -n "s/.*RESULT $row \([0-9]*\) ns.*/\1/p" "$OUT/$side-"[123].log | sort -n | tr '\n' ' ')
    echo "$row, $side: $(echo "$all" | awk '{print $2}') ns (launches: $all)"
  done
done | tee "$OUT/cost.txt"
