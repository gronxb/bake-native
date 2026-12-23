#!/usr/bin/env bash
# scroll.sh <adb serial> <base.apk> <head.apk> <fling.jar>   from the repository root. Real scrolling frames of react/rn-migration in the example app
# of two builds, judged by the scroll adapter of the shared kit (origin/test/553-scroll-adapter). The page has 5,000 rows of text and
# draws nothing while it stands still, so a list that still moves can be told from one that does not.
# Both are release APKs of examples/android-brownfield with the same bundles: make.ts --no-run at the commit before the change and at the change.
#
# Fixed before the first run: 6 pairs of base against base, then 6 pairs of base against head, alternating which build goes first. The
# adapter's own limits: at most 5 more missed frames in total, and a longer longest gap in at most 4 of the 6 pairs. When base against base
# is outside them, this device cannot answer.
# One observation is a new process, 4 swipes to warm up and 8 measured ones, each from the finger's lift for 500 ms: about 240 frames at
# 60 Hz. Before each swipe no frame was drawn for 300 ms. A swipe after which the list did not coast makes the whole observation invalid: it is
# repeated and counted, and the fourth invalid one of the whole run ends it. Only the list's position before and after the swipe decides that,
# with at least half the screen's height beyond the finger's way. Missing frames never make a repeat: they count against their build.
# About 100 s for each observation with its install, not measured since the position is read: 20 minutes for the control, 20 for the comparison.
# OWN_IDS=1 for the apps of moved.sh, base.apk and head.apk, whose application IDs end in the name of the file.
# Also fixed: base against base may differ by at most 3 points in the share of missed frames, whichever side is worse.
# The three files have to be the ones named below, by SHA-256.
# Exit status: 0 no large loss, 1 PROFILE or a failed run, 2 CANNOT ANSWER.
set -eu
[ $# = 4 ] && [ -f "$2" ] && [ -f "$3" ] && [ -f "$4" ] || { sed -n 2p "$0"; exit 1; }
is() { [ "$(shasum -a 256 "$1" | cut -d ' ' -f 1)" = "$2" ] || { echo "STOP: $1 is another file, wanted $2"; exit 1; }; }
is "$2" 5be1778ddac2b0fb895b970f59a0f188fb9e242eb7f7504f038427b55417479e # 53427d659, main before #654
is "$3" e40a5e07d6c3a60468d6b4e120679e241776c2e16789475a076837fa7de0a904 # db08a3a12, #654
is "$4" b542cc2e6e0c92aa96aaa78c664b56f3aef94d6a09d2248f2a57d08ddca5d3d5; JAR=$4
. tools/android-ime-probe/scales.sh; A="adb -s $1"; need_normal_scales
w() { command -v cygpath >/dev/null && cygpath -m "$1" || echo "$1"; }
KIT=ca8f9279b2fee48394e2b66fc35390d98eb29ec6; O=build/android-scroll/$(date +%Y%m%d-%H%M%S)-$$; mkdir -p "$O"
for f in scroll-adapter paired-runs; do git show $KIT:benchmarks/$f.mjs >"$O/$f.mjs"; done
HERE=$(w "$(cd "$(dirname "$0")" && pwd)"); SERIAL=$1; invalid=0
observation() { # <apk> <out without .json> <side>
  local try=1 status
  [ -z "${OWN_IDS:-}" ] || export APP_ID=com.bakenative.examples.brownfield.$(basename "$1" .apk)
  while :; do
    status=0; node "$HERE/frames.mjs" "$SERIAL" "$1" "$2.json" "$JAR" || status=$?
    [ $status = 3 ] || return $status
    invalid=$((invalid + 1)); echo "INVALID observation $invalid of the run, on $3: $(basename "$2")"
    mv "$2.raw.json" "$2-invalid-$try.raw.json"; try=$((try + 1))
    [ $invalid -le 3 ] || { echo "CANNOT ANSWER: more than 3 invalid observations"; exit 2; }
  done
}
campaign() { # <name> <apk of base> <apk of head>. Each step says what a failure does: set -e is off in a function whose status is read.
  local log=$O/$1.jsonl
  node "$O/paired-runs.mjs" init "$log" 6 --order=AB,BA --zero=missed missed expected longestGap || return 1
  for n in 1 2 3 4 5 6; do
    local sides="base head"; [ $((n % 2)) = 1 ] || sides="head base"
    for side in $sides; do
      local apk=$2; [ $side = base ] || apk=$3
      observation "$apk" "$O/$1-$n-$side" $side || return 1
      node "$O/paired-runs.mjs" json "$log" $side $n node "$O/scroll-adapter.mjs" "$O/$1-$n-$side.json" || return 1
    done
    echo "$1: pair $n of 6"
  done
  node "$O/paired-runs.mjs" compare "$log" || return 1
  decision=$(node "$O/scroll-adapter.mjs" decide "$log") || true
  echo "$1: ${decision:=no decision}"
  case $decision in *'"decision":"NO LARGE LOSS FOUND"'*) ;; *'"decision":"PROFILE"'*) return 4 ;; *) return 1 ;; esac
}
echo "API $(adb -s "$SERIAL" shell getprop ro.build.version.sdk), $(adb -s "$SERIAL" shell getprop ro.product.model)"
status=0; campaign control "$2" "$2" || status=$?
[ $status != 4 ] || { echo "CANNOT ANSWER: the same build is outside the limits against itself"; exit 2; }
[ $status = 0 ] || { echo "FAIL: the control did not finish"; exit 1; }
node -e 'const { base, head } = JSON.parse(process.argv[1]); const share = (one) => (100 * one.missed) / one.expected;
const points = Math.abs(share(base) - share(head)); console.log(`control: ${points.toFixed(2)} points apart`); process.exit(points > 3 ? 1 : 0)' "$decision" ||
  { echo "CANNOT ANSWER: the same build differs from itself by more than 3 points"; exit 2; }
campaign change "$2" "$3" || status=$?
echo "invalid observations, each repeated: $invalid"
[ $status = 0 ] || [ $status = 4 ] || echo "FAIL: the comparison did not finish"
[ $status = 0 ] || exit 1
