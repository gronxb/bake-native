#!/usr/bin/env bash
# scroll.sh <adb serial> <base.apk> <its sha256> <head.apk> <its sha256> <fling.jar> [work]   from the repository root
# Real scrolling frames of react/coin-list in the example app of two builds, judged by the scroll adapter of the shared kit
# (origin/test/553-scroll-adapter). Each side is built whole with its own compiler and packages: "whole version, not the host alone".
# Both are release APKs: node examples/android-brownfield/make.ts --no-run, at each commit.
#
# In this order; each step has to pass before the next one starts:
# 1. The files have the given hashes. Both APKs come from a clean commit, have the same ABIs, bytecode version and Gradle release settings (R8), and the page
#    source of 31b367050. An APK that needs a changed page names each change in PAGE-CHANGES.md and its commit in PAGE_CHANGED=<commit>.
# 2. The app that is installed is that file. Its hash, commit and versionName are printed. (versionName is 1.0 on both sides, so it is the
#    hash and the commit that tell them apart.)
# 3. The same work (work.mjs): rows and views mounted at the start and after the same drags, the distance, the number of rows and the scroll
#    length. A difference ends the run. A reader looks at the four pictures. With "work" as last argument the run ends here.
# 4. 6 pairs of base against base, then 6 pairs of base against head, alternating which build goes first. The adapter's own limits: at most 5
#    more missed frames in total, and a longer longest gap in at most 4 of the 6 pairs. Base against base may differ by at most 3 points in the
#    share of missed frames, whichever side is worse. When base against base is outside them, this device cannot answer.
# One observation is a new process, 4 swipes to warm up and 8 measured ones, each from the finger's lift for 500 ms: about 240 frames at 60 Hz.
# A swipe after which the list did not coast makes the whole observation invalid: it is repeated and counted, and the fourth invalid one of the
# run ends it. Only the list's position decides that. Missing frames never make a repeat: they count against their build.
# Exit status: 0 no large loss, 1 PROFILE or a failed run, 2 CANNOT ANSWER.
set -eu
[ $# -ge 6 ] && [ $# -le 7 ] && [ "${7:-work}" = work ] && [ -f "$2" ] && [ -f "$4" ] && [ -f "$6" ] || { sed -n 2p "$0"; exit 1; }
SERIAL=$1 BASE=$2 BASE_SUM=$3 HEAD=$4 HEAD_SUM=$5 JAR=$6 ONLY=${7:-}
OLD=31b3670504560800c4dc2810bbed1024900addd5; PAGE="examples/react-coin-list examples/showcase/src"
SCALES_FROM=9d3c8c115; KIT=ca8f9279b2fee48394e2b66fc35390d98eb29ec6; FLING=b542cc2e6e0c92aa96aaa78c664b56f3aef94d6a09d2248f2a57d08ddca5d3d5
APP=${APP_ID:-com.bakenative.examples.brownfield}
w() { command -v cygpath >/dev/null && cygpath -m "$1" || echo "$1"; }
sum() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
is() { [ "$(sum "$1")" = "$2" ] || { echo "STOP: $1 is another file: $(sum "$1"), wanted $2"; exit 1; }; }
is "$BASE" "$BASE_SUM"; is "$HEAD" "$HEAD_SUM"; is "$JAR" "$FLING"

commit_of() { unzip -p "$1" assets/react/build.json | sed -nE 's/^\{"commit":"([^"]+)"\}.*/\1/p'; }
BUILD=examples/android-brownfield/app/build.gradle.kts # R8, resource shrinking and the ABI filter
settings() { # ABIs, bytecode version of the page
  echo "abi=$(unzip -Z1 "$1" | sed -nE 's#^lib/([^/]+)/.*#\1#p' | sort -u | paste -sd, -)" \
    "bytecode=$(unzip -p "$1" assets/react/coin-list/app.hbc | od -An -tu4 -j8 -N4 | tr -d ' ')"
}
for side in BASE HEAD; do
  apk=${!side}; c=$(commit_of "$apk")
  case $c in '' | unknown | *+dirty) echo "STOP: $apk is from commit \"$c\", not from a clean one"; exit 1 ;; esac
  full=$(git rev-parse --verify --quiet "$c^{commit}") || { echo "STOP: commit $c is not in this repository"; exit 1; }
  [ $side = HEAD ] || [ "$full" = $OLD ] || { echo "STOP: the base is $full, wanted $OLD"; exit 1; }
  unzip -Z1 "$apk" | grep -qx assets/react/coin-list/app.hbc || { echo "STOP: $apk has no page react/coin-list"; exit 1; }
  git diff --quiet $OLD "$full" -- $BUILD || { echo "STOP: $BUILD of $full is not that of $OLD: compare the release settings first"; exit 1; }
  # shellcheck disable=SC2086
  if ! git diff --quiet $OLD "$full" -- $PAGE; then
    [ "${PAGE_CHANGED:-}" = "$full" ] || { echo "STOP: the page of $full is not that of $OLD:"; git diff --stat $OLD "$full" -- $PAGE; exit 1; }
    echo "$side: the page differs from $OLD, see PAGE-CHANGES.md"
  fi
  echo "$side sha256=$(sum "$apk") commit=$full $(settings "$apk")"
done
[ "$(settings "$BASE")" = "$(settings "$HEAD")" ] || { echo "STOP: the two APKs differ in their ABIs or in the bytecode version"; exit 1; }

HERE=$(cd "$(dirname "$0")" && pwd); O=build/android-scroll/$(date +%Y%m%d-%H%M%S)-$$; mkdir -p "$O"
for f in scroll-adapter paired-runs; do git show $KIT:benchmarks/$f.mjs >"$O/$f.mjs"; done
git show $SCALES_FROM:tools/android-ime-probe/scales.sh >"$O/scales.sh"
echo '{"type":"module"}' >"$O/package.json"; git show $OLD:examples/showcase/src/data.js >"$O/data.js"
COINS=$(w "$(cd "$O" && pwd)/data.js"); export COINS; HERE=$(w "$HERE")
A="adb -s $SERIAL"; . "$O/scales.sh"; need_normal_scales
echo "API $($A shell getprop ro.build.version.sdk), $($A shell getprop ro.product.model)"

installed() { # <side> <sha256>: what is on the device after an install
  local path at name
  path=$($A shell pm path "$APP" | tr -d '\r' | sed -n 's/^package://p'); at=$($A shell sha256sum "$path" | cut -d ' ' -f 1)
  name=$($A shell dumpsys package "$APP" | tr -d '\r' | sed -nE 's/^ *versionName=(.*)$/\1/p' | head -1)
  echo "installed for $1: sha256=$at versionName=$name"
  [ "$at" = "$2" ] || { echo "STOP: another build is installed"; return 1; }
}
for side in base head; do
  apk=$BASE want=$BASE_SUM; [ $side = base ] || { apk=$HEAD; want=$HEAD_SUM; }
  node "$HERE/work.mjs" look "$SERIAL" "$apk" "$JAR" "$O/work-$side.json"
  installed $side "$want"
done
echo "look at: $O/work-{base,head}-{start,after}.png"
node "$HERE/work.mjs" same "$O/work-base.json" "$O/work-head.json" || { echo "CANNOT ANSWER: the two builds do not do the same work"; exit 2; }
[ -z "$ONLY" ] || exit 0

invalid=0
observation() { # <apk> <out without .json> <side>
  local try=1 status want=$BASE_SUM
  [ "$1" = "$BASE" ] || want=$HEAD_SUM
  while :; do
    status=0; node "$HERE/frames.mjs" "$SERIAL" "$1" "$2.json" "$JAR" || status=$?
    [ $status = 3 ] || break
    invalid=$((invalid + 1)); echo "INVALID observation $invalid of the run, on $3: $(basename "$2")"
    mv "$2.raw.json" "$2-invalid-$try.raw.json"; try=$((try + 1))
    [ $invalid -le 3 ] || { echo "CANNOT ANSWER: more than 3 invalid observations"; exit 2; }
  done
  [ $status = 0 ] && installed "$3" "$want"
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
status=0; campaign control "$BASE" "$BASE" || status=$?
[ $status != 4 ] || { echo "CANNOT ANSWER: the same build is outside the limits against itself"; exit 2; }
[ $status = 0 ] || { echo "FAIL: the control did not finish"; exit 1; }
node -e 'const { base, head } = JSON.parse(process.argv[1]); const share = (one) => (100 * one.missed) / one.expected;
const points = Math.abs(share(base) - share(head)); console.log(`control: ${points.toFixed(2)} points apart`); process.exit(points > 3 ? 1 : 0)' "$decision" ||
  { echo "CANNOT ANSWER: the same build differs from itself by more than 3 points"; exit 2; }
campaign change "$BASE" "$HEAD" || status=$?
echo "invalid observations, each repeated: $invalid"
echo "whole version, not the host alone"
[ $status = 0 ] || [ $status = 4 ] || echo "FAIL: the comparison did not finish"
[ $status = 0 ] || exit 1
