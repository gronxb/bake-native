#!/bin/bash
# One iOS session of scenarios/nested-press. Two steps, each on the coordinator's word:
#   run-ios.sh build <worktree>   builds the Brownfield app; touches no simulator
#   run-ios.sh run <worktree>     installs it, runs the 6 tests once, removes it
# The script never boots, erases or sets up a simulator, and never answers a dialog.
# Exit: 0 all passed; 1 a test failed; 75 "NOT RUN", no result of a test; 124 over its time; else the runner's code.
set -um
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
end_job() { # INT first, so that the runner closes its own session
  [ -n "$JOB" ] || return 0
  for signal in INT TERM KILL; do
    kill -0 -- "-$JOB" 2>/dev/null || break
    kill -s "$signal" -- "-$JOB" 2>/dev/null
    for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 -- "-$JOB" 2>/dev/null || break; sleep 1; done
  done
  JOB=
}
limited() { # limited <seconds> <log> <command...>: 124 when it was ended at the limit
  local limit=$1 log=$2 code; shift 2
  "$@" >"$log" 2>&1 </dev/null &
  JOB=$!
  local end=$((SECONDS + limit))
  while kill -0 "$JOB" 2>/dev/null; do
    if [ "$SECONDS" -ge "$end" ]; then end_job; return 124; fi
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
limited "$RUN_LIMIT" "$OUT/run.log" \
  pnpm e2e:ios scenarios/nested-press --retries 0 --workers 1 --output "$OUT/report"
CODE=$?
cat "$OUT/run.log"
[ "$CODE" = 124 ] && echo "ended after $RUN_LIMIT s" >&2
# Without the name of one test in the log, no test gave a result.
if [ "$CODE" != 0 ] && ! grep -qE "keeps a press on the inner|reaches the field in a row|takes a press on a disabled" "$OUT/run.log"; then
  stop "no test gave a result (the runner ended with $CODE)"
fi
echo "exit $CODE"
exit "$CODE"
