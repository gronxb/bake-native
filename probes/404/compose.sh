#!/bin/sh
# Counts insets, layouts and commits of a card that scrolls under the status bar (Robolectric),
# first with fix A of #722, then with the sources of main. Run in a clean worktree of this branch.
set -eu
cd "$(dirname "$0")/../.."
S=native/android/bakenative/src
T=$S/test/kotlin/com/bakenative/ScrolledCardInsetsProbe.kt
R=native/android/bakenative/build/test-results/testDebugUnitTest
[ -z "$(git status --porcelain)" ] || { echo "the worktree is not clean"; exit 1; }
BRANCH="$(git rev-parse HEAD)"
code=0
LOGS="$(mktemp -d)"
echo "gradle logs: $LOGS"
run() {
  echo "== $1"
  rm -rf "$R"
  sh native/android/gradlew --project-dir native/android :bakenative:testDebugUnitTest \
    --tests com.bakenative.ScrolledCardInsetsProbe >"$LOGS/$1.log" 2>&1 || { code=1; tail -n 60 "$LOGS/$1.log"; }
  grep -h '^PROBE' "$R"/*.xml || { code=1; echo "no result"; }
}
run a
git rm -rq "$S"
git checkout 291fc1519 -- "$S"
git checkout "$BRANCH" -- "$T"
run main
git reset -q --hard "$BRANCH"
exit $code
