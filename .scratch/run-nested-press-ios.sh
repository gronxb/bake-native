#!/bin/bash
# One iOS session of scenarios/nested-press. Two steps, each on the coordinator's word:
#   run-ios.sh build <worktree>   builds the Brownfield app; touches no simulator
#   run-ios.sh run <worktree>     installs it, runs the 6 tests once, removes it
# The script never boots, erases or sets up a simulator, and never answers a dialog.
# Before each touch nested-press-ios-guard.mjs, which lies beside this file, reads the screen. When it is not our page
# alone, the touch is not sent and the run ends: code 76, the reason, the tree and a picture are kept.
# Exit: 0 all passed; 1 a test failed; 75 "NOT RUN", no result of a test; 76 ended by the guard; 124 over its time;
# else the runner's code.
set -um
GUARD=$(cd "$(dirname "$0")" && pwd)/nested-press-ios-guard.mjs
GUARD_SHA=5f8ab80e91dec2bb43e8739d62bbf18e75c1eeb2c20ca53c75a82f778cd77879
TOUCHES=28 # of the six tests; a pass with another count is no pass
HEAD=1f10bbf445d382ae8fc4cf302c4e8b84f0ee7d17
UDID=10AB9405-035A-4243-8D85-154B641AA009
APP_ID=com.bakenative.examples.brownfield
PROJECT=examples/ios-brownfield/iOSBrownfield.xcodeproj/project.pbxproj
BUILD_LIMIT=${BUILD_LIMIT:-5400}   # seconds
RUN_LIMIT=${RUN_LIMIT:-900}        # seconds
LAST=${LAST:-1830}                 # HHMM of today; a run that could end later does not start
MODE=${1:-}; WT=${2:-}
stop() { echo "NOT RUN: $*" >&2; exit 75; }

JOB=
STOP_FILE=
end_job() { # INT first, so that the runner closes its own session
  [ -n "$JOB" ] || return 0
  for signal in INT TERM KILL; do
    kill -0 -- "-$JOB" 2>/dev/null || break
    kill -s "$signal" -- "-$JOB" 2>/dev/null
    for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 -- "-$JOB" 2>/dev/null || break; sleep 1; done
  done
  JOB=
}
limited() { # limited <seconds> <log> <command...>: 124 when it was ended at the limit, 76 when by the guard
  local limit=$1 log=$2 code; shift 2
  "$@" >"$log" 2>&1 </dev/null &
  JOB=$!
  local end=$((SECONDS + limit))
  while kill -0 "$JOB" 2>/dev/null; do
    if [ "$SECONDS" -ge "$end" ]; then end_job; return 124; fi
    if [ -n "$STOP_FILE" ] && [ -e "$STOP_FILE" ]; then
      # Time for the last picture; the guard sends nothing any more.
      for _ in 1 2 3 4 5 6 7 8; do [ -e "${STOP_FILE%/*}/stop.png" ] && break; sleep 1; done
      end_job; return 76
    fi
    sleep 1
  done
  wait "$JOB"; code=$?
  JOB=
  return "$code"
}

[ -d "$WT" ] || stop "usage: run-ios.sh build|run <worktree>"
cd "$WT" || stop "no $WT"
WT=$PWD
[ "$(git rev-parse HEAD)" = "$HEAD" ] || stop "the worktree is not at $HEAD"
CHANGED=$(git status --porcelain --untracked-files=no) || stop "git status failed"
# The build may write this one file anew.
[ -z "$CHANGED" ] || { [ "$MODE" = run ] && [ "$CHANGED" = " M $PROJECT" ]; } || stop "the worktree has changes: $CHANGED"
export E2E_CONTROL=local E2E_IOS_CONFIGURATION=Release
export BAKE_RUST_SLICES=ios-sim NX_DAEMON=false CARGO_INCREMENTAL=0
unset CARGO_TARGET_DIR XCODE_XCCONFIG_FILE
APP=$(node --input-type=module -e "const m = await import('./tests/e2e/ios-configuration.ts'); console.log(m.iosAppPath('tests/e2e/.out/ios-build', 'Release'))") || stop "no app path"
PAGES="ReactBundle/nested-press/app.hbc OctaneBundle/nested-press/app.hbc"
STAMP=tests/e2e/.out/nested-press-ios-built
mkdir -p tests/e2e/.out

if [ "$MODE" = build ]; then
  rm -f "$STAMP"
  trap end_job EXIT
  trap 'exit 130' INT TERM
  START=$(mktemp) || stop "no temporary file"
  sleep 1
  LOG=$WT/tests/e2e/.out/nested-press-ios-build.log
  echo "build log $LOG"
  limited "$BUILD_LIMIT" "$LOG" node tests/e2e/prepare.ts ios || { code=$?; tail -20 "$LOG"; rm -f "$START"; stop "the build ended with $code (124: over $BUILD_LIMIT s)"; }
  for page in $PAGES; do
    [ -s "$APP/$page" ] || stop "the app has no $page"
    [ "$APP/$page" -nt "$START" ] || stop "$page in the app is older than this build"
  done
  rm -f "$START"
  echo "$HEAD" > "$STAMP"
  echo "built at $HEAD: $WT/$APP"
  exit 0
fi

[ "$MODE" = run ] || stop "usage: run-ios.sh build|run <worktree>"
[ "$(cat "$STAMP" 2>/dev/null)" = "$HEAD" ] || stop "no app built at $HEAD"
for page in $PAGES; do [ -s "$APP/$page" ] || stop "the app has no $page"; done
[ "$(shasum -a 256 "$GUARD" 2>/dev/null | cut -d' ' -f1)" = "$GUARD_SHA" ] || stop "no guard with the hash $GUARD_SHA beside this script"
E2E=$WT/tests/e2e/node_modules/e2e/dist/cli/bin.js
[ -f "$E2E" ] || stop "no $E2E"
NOW=$((10#$(date +%H) * 60 + 10#$(date +%M)))
END=$((10#$LAST / 100 * 60 + 10#$LAST % 100))
# One minute more for the install, the end of the runner and the removal.
[ $((NOW + RUN_LIMIT / 60 + 1)) -le "$END" ] || stop "a run of up to $RUN_LIMIT s could end after $LAST"
xcrun simctl list devices booted | grep -q "$UDID" || stop "simulator $UDID is not booted"
# A copy that somebody else installed is not ours to replace or remove.
xcrun simctl get_app_container "$UDID" "$APP_ID" >/dev/null 2>&1 && stop "$APP_ID is already installed"

OUT=$WT/tests/e2e/.out/nested-press-ios-$(date +%H%M%S)
mkdir -p "$OUT/pictures" || stop "no $OUT"
SHOTS=
cleanup() {
  trap '' INT TERM
  end_job
  [ -n "$SHOTS" ] && kill -- "-$SHOTS" 2>/dev/null
  if xcrun simctl uninstall "$UDID" "$APP_ID"; then echo "app removed"; else echo "THE APP WAS NOT REMOVED" >&2; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
xcrun simctl install "$UDID" "$APP" || stop "the install failed"
# Pictures stay on this machine. They show a dialog inside the simulator afterwards; they do not stop the run.
( while sleep 3; do xcrun simctl io "$UDID" screenshot "$OUT/pictures/$(date +%H%M%S).png" >/dev/null 2>&1; done ) &
SHOTS=$!
echo "run log $OUT/run.log"
export E2E_IOS_DEVICE=$UDID
export NESTED_PRESS_GUARD_DIR=$OUT NESTED_PRESS_APP_ID=$APP_ID NESTED_PRESS_UDID=$UDID
STOP_FILE=$OUT/STOP
# What `pnpm e2e:ios` runs, with the guard loaded.
cd "$WT/tests/e2e" || stop "no tests/e2e"
limited "$RUN_LIMIT" "$OUT/run.log" \
  node --import "$GUARD" "$E2E" run --target ios scenarios/nested-press --retries 0 --workers 1 --output "$OUT/report"
CODE=$?
cat "$OUT/run.log"
echo "--- guard"
cat "$OUT/guard.log" 2>/dev/null
# Also when the runner ended by itself first.
[ -e "$STOP_FILE" ] && { echo "ENDED BY THE GUARD, no touch sent: $(cat "$STOP_FILE")" >&2; exit 76; }
[ "$CODE" = 124 ] && echo "ended after $RUN_LIMIT s" >&2
# Without the name of one test in the log, no test gave a result.
if [ "$CODE" != 0 ] && ! grep -qE "keeps a press on the inner|reaches the field in a row|takes a press on a disabled" "$OUT/run.log"; then
  stop "no test gave a result (the runner ended with $CODE)"
fi
SENT=$(grep -c " TOUCH OK " "$OUT/guard.log" 2>/dev/null)
[ "$CODE" != 0 ] || [ "$SENT" = "$TOUCHES" ] || stop "the guard saw $SENT touches, not $TOUCHES"
echo "exit $CODE"
exit "$CODE"
