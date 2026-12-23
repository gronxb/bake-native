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
echo "gradle logs and reports: $LOGS"
run() {
  echo "== $1"
  rm -rf "$R"
  name="$1"
  shift
  sh native/android/gradlew --project-dir native/android --continue :bakenative:testDebugUnitTest \
    "$@" >"$LOGS/$name.log" 2>&1 || { code=1; tail -n 60 "$LOGS/$name.log"; }
  # The next part replaces the reports of this one, so they are kept in a folder of its own.
  mkdir -p "$LOGS/$name"
  cp "$R"/*.xml "$LOGS/$name/" 2>/dev/null || true
  grep -ho 'PROBE .*' "$LOGS/$name"/*.xml || { code=1; echo "no result"; }
}
SCROLL=com.bakenative.ScrolledCardInsetsProbe
STACK=com.bakenative.BakeScreenStackTest
run a --tests $SCROLL
# Two tests of this class fail on purpose: they print the places first.
before=$code
run places --tests "$STACK.nonEdgeToEdgePerFragment*" --tests "$STACK.firstPushWithoutPreShown*"
code=$before
git rm -rq "$S"
git checkout 291fc1519 -- "$S"
git checkout "$BRANCH" -- "$T"
run main --tests $SCROLL
git reset -q --hard "$BRANCH"
exit $code
