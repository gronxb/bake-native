#!/bin/bash
# One iOS session of scenarios/nested-press. Two steps, each on the coordinator's word:
#   run-ios.sh build <worktree>   builds the Brownfield app; touches no simulator
#   run-ios.sh run <worktree>     installs it, runs the 6 tests once, removes it
# The script never boots, erases or sets up a simulator, and never answers a dialog.
set -u
HEAD=1f10bbf445d382ae8fc4cf302c4e8b84f0ee7d17
UDID=10AB9405-035A-4243-8D85-154B641AA009
APP_ID=com.bakenative.examples.brownfield
MODE=${1:-}; WT=${2:-}
stop() { echo "STOP: $*" >&2; exit 2; }
[ -d "$WT" ] || stop "usage: run-ios.sh build|run <worktree>"
cd "$WT" || stop "no $WT"
[ "$(git rev-parse HEAD)" = "$HEAD" ] || stop "the worktree is not at $HEAD"
[ -z "$(git status --porcelain --untracked-files=no)" ] || stop "the worktree has changes"
export E2E_CONTROL=local E2E_IOS_CONFIGURATION=Release
APP=$(node --input-type=module -e "const m = await import('./tests/e2e/ios-configuration.ts'); console.log(m.iosAppPath('tests/e2e/.out/ios-build', 'Release'))") || stop "no app path"
STAMP=tests/e2e/.out/ios-build/built-at

if [ "$MODE" = build ]; then
  rm -f "$STAMP"
  node tests/e2e/prepare.ts ios || stop "the build failed"
  [ -d "$APP" ] || stop "the build left no app at $APP"
  echo "$HEAD" > "$STAMP"
  echo "built at $HEAD"; exit 0
fi
[ "$MODE" = run ] || stop "usage: run-ios.sh build|run <worktree>"
[ -d "$APP" ] && [ "$(cat "$STAMP" 2>/dev/null)" = "$HEAD" ] || stop "no app built at $HEAD"
xcrun simctl list devices booted | grep -q "$UDID" || stop "simulator $UDID is not booted"
# A copy that somebody else installed is not ours to replace or remove.
xcrun simctl get_app_container "$UDID" "$APP_ID" >/dev/null 2>&1 && stop "$APP_ID is already installed"

OUT=tests/e2e/.out/nested-press-ios-$(date +%H%M%S)
mkdir -p "$OUT/pictures"
SHOTS=
cleanup() {
  [ -n "$SHOTS" ] && kill "$SHOTS" 2>/dev/null
  xcrun simctl uninstall "$UDID" "$APP_ID" && echo "app removed"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
xcrun simctl install "$UDID" "$APP" || stop "the install failed"
# Pictures stay on this machine. They show a dialog afterwards; they do not stop the run.
( while sleep 3; do xcrun simctl io "$UDID" screenshot "$OUT/pictures/$(date +%H%M%S).png" >/dev/null 2>&1; done ) &
SHOTS=$!
E2E_IOS_DEVICE=$UDID pnpm e2e:ios scenarios/nested-press --retries 0 --workers 1 \
  --output "$WT/$OUT/report" 2>&1 | tee "$OUT/run.log"
CODE=${PIPESTATUS[0]}
echo "exit $CODE, log $WT/$OUT/run.log"
exit "$CODE"
