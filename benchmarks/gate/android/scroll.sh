#!/usr/bin/env bash
# scroll.sh <adb serial> <base.apk> <its sha256> <head.apk> <its sha256> <fling.jar> <its sha256> work | control <work folder> | change <control folder> <work folder>
# From the repository root. Each step prints the folder that the next one needs.
# Real scrolling frames of react/coin-list in the example app of two builds, judged by the scroll adapter of the shared kit
# (origin/test/553-scroll-adapter) and the limits of #738 (judge.mjs). Each side is built whole with its own compiler and packages: "whole version, not the host alone".
# fling.jar is built from tools/android-fling of keep/738-fling at d94d09280. Another d8 can give another hash.
# Both are release APKs: node examples/android-brownfield/make.ts --no-run --abis arm64-v8a --only coin-list, at each commit.
#
# Every step first checks this:
# - The files have the given hashes. Both APKs come from a clean commit, have the same ABIs, bytecode version and Gradle release settings (R8),
#   and the page source of 31b367050. An APK that needs a changed page names each change in PAGE-CHANGES.md and its commit in PAGE_CHANGED=<commit>.
# - The display is fixed at 60 Hz, and the app that is installed is that file. Its hash, commit and versionName are printed. (versionName is 1.0
#   on both sides, so it is the hash and the commit that tell them apart.)
# The three steps, in this order and each on its own:
# work     Times nothing. The same work (work.mjs): rows and views mounted at the start and after the same drags, the distance, the number of rows
#          and the scroll length. Each build is read twice. One that differs from itself cannot be read this way, and that says nothing about the
#          other. Then a difference between the builds ends the run. A reader looks at the pictures. It also shows whether the list's position,
#          a coast and the work times can be read on this device. After the first timing the page is not changed.
#          A device without the columns for the work times stops here. Then WORK_TIMES=none, in all steps, counts only the missed frames, and the
#          report says so.
# control  PAIRS (12) pairs of base against base. It says how many are needed; with more, repeat it with PAIRS=<number>, which holds for change too.
#          A measure that breaks its limit here cannot answer.
# change   the same number of pairs of base against head, alternating which build goes first. It takes only a control of the same base, fling.jar, device and
#          scripts, on the same boot and at most 2 hours after the control ended, and a work step of the same two builds there (an earlier boot is
#          fine: it times nothing). The median work of a frame on the main and on the render thread decides:
#          the whole 95 % range of its change is at 3 % or below; the 90th percentile too, if it can answer. By fixed limits, not a range: for 12 pairs, at most 10 more
#          missed frames in total, and a longer longest gap in at most 8 of 12 pairs. Both grow with the number of pairs.
# About 100 s for each observation, not measured: 40 minutes for the control and 40 for the change, without a pause.
# One observation is a new process, 4 swipes to warm up and 8 measured ones, each from the finger's lift for 500 ms: about 240 frames at 60 Hz.
# A swipe after which the list did not coast makes the whole observation invalid: it is repeated and counted, and the fourth invalid one of the
# run ends it. Only the list's position decides that. Missing frames never make a repeat: they count against their build.
# The folder of a step holds the device's own IDs (the file "identity") and stays on this machine. A report or an issue gets only the hashes and
# the Android version.
# Exit status: 0 within the limits, 1 TOO SLOW, ABOVE 3 % or a failed run, 2 CANNOT ANSWER.
set -eu
case "$#${8:-}" in 8work | 9control | 10change) ;; *) sed -n 2,3p "$0"; exit 1 ;; esac
export PAIRS=${PAIRS:-12}; case $PAIRS in *[!0-9]* | *[13579]) echo "STOP: PAIRS is an even number from 12"; exit 1 ;; esac
[ "$PAIRS" -ge 12 ] || { echo "STOP: PAIRS is an even number from 12"; exit 1; }
[ -f "$2" ] && [ -f "$4" ] && [ -f "$6" ] || { echo "STOP: a file is missing"; exit 1; }
SERIAL=$1 BASE=$2 BASE_SUM=$3 HEAD=$4 HEAD_SUM=$5 JAR=$6 JAR_SUM=$7 STEP=$8
OLD=31b3670504560800c4dc2810bbed1024900addd5; PAGE="examples/react-coin-list examples/showcase/src"
SCALES_FROM=9d3c8c115; KIT=ca8f9279b2fee48394e2b66fc35390d98eb29ec6
APP=${APP_ID:-com.bakenative.examples.brownfield}
w() { command -v cygpath >/dev/null && cygpath -m "$1" || echo "$1"; }
sum() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
is() { [ "$(sum "$1")" = "$2" ] || { echo "STOP: $1 is another file: $(sum "$1"), wanted $2"; exit 1; }; }
is "$BASE" "$BASE_SUM"; is "$HEAD" "$HEAD_SUM"; is "$JAR" "$JAR_SUM"
echo "fling.jar sha256=$JAR_SUM, the same for both sides"

commit_of() { unzip -p "$1" assets/react/build.json | sed -nE 's/^\{"commit":"([^"]+)"\}.*/\1/p'; }
BUILD=examples/android-brownfield/app/build.gradle.kts # R8, resource shrinking and the ABI filter
release() { git show "$1:$BUILD" | sed -E 's/^( *minSdk = )[0-9]+$/\1/'; } # the lowest Android version belongs to each version (29, then 28 since #869)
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
  [ "$(release $OLD)" = "$(release "$full")" ] || { echo "STOP: $BUILD of $full is not that of $OLD: compare the release settings first"; exit 1; }
  # shellcheck disable=SC2086
  if ! git diff --quiet $OLD "$full" -- $PAGE; then
    [ "${PAGE_CHANGED:-}" = "$full" ] || { echo "STOP: the page of $full is not that of $OLD:"; git diff --stat $OLD "$full" -- $PAGE; exit 1; }
    echo "$side: the page differs from $OLD, see PAGE-CHANGES.md"
  fi
  echo "$side sha256=$(sum "$apk") commit=$full $(settings "$apk")"
done
# What else ships in the app and can differ: build files, locked versions and R8 rules of the library and of the app. That is part of the
# product, so it is named in the report and stops nothing.
shipped() { # <old commit> <new commit>
  local changed; changed=$(git diff -U0 "$1" "$2" -- ':(glob)native/android/**/*.gradle.kts' ':(glob)examples/android-brownfield/**/*.gradle.kts' \
    ':(glob)**/android*/**/*.pro' ':(glob)**/libs.versions.toml' ':(glob)native/android/**/*.properties' ':(glob)examples/android-brownfield/**/*.properties' |
    grep -E '^(\+\+\+ |[-+][^-+])' || true)
  [ -n "$changed" ] || { echo "library and app build files, locked versions and R8 rules: the same on both sides"; return 0; }
  echo "SHIPPED WITH THE APP AND DIFFERENT (- old, + new):"; echo "$changed"
}
shipped $OLD "$full" # the loop above ends with HEAD
[ "$(settings "$BASE")" = "$(settings "$HEAD")" ] || { echo "STOP: the two APKs differ in their ABIs or in the bytecode version"; exit 1; }

HERE=$(cd "$(dirname "$0")" && pwd); O=build/android-scroll/$(date +%Y%m%d-%H%M%S)-$$; mkdir -p "$O"
for f in scroll-adapter paired-runs; do git show $KIT:benchmarks/$f.mjs >"$O/$f.mjs"; done
git show $SCALES_FROM:tools/android-ime-probe/scales.sh >"$O/scales.sh"
echo '{"type":"module"}' >"$O/package.json"; git show $OLD:examples/showcase/src/data.js >"$O/data.js"
SHARED=$(w "$(cd "$O" && pwd)"); COINS=$SHARED/data.js; export COINS SHARED; HERE=$(w "$HERE")
A="adb -s $SERIAL"; . "$O/scales.sh"; need_normal_scales
echo "Android $($A shell getprop ro.build.version.release | tr -d '\r'), API $($A shell getprop ro.build.version.sdk | tr -d '\r')"

fixed_rate() { # reads only: a display with other rates than 60 Hz has to be held at 60
  local rates low high; rates=$($A shell dumpsys display | tr -d '\r' | grep -oE '(fps|[rR]efreshRate)=[0-9.]+' | cut -d= -f2 | xargs printf '%.0f\n' | grep -v '^0$' | sort -nu | paste -sd' ' -)
  low=$($A shell settings get system min_refresh_rate | tr -d '\r'); high=$($A shell settings get system peak_refresh_rate | tr -d '\r')
  echo "display: rates ${rates:-unknown}, min_refresh_rate=$low peak_refresh_rate=$high"
  [ "$rates" = 60 ] || { case " $rates " in *' 60 '*) ;; *) false ;; esac && [ "${low%.0}" = 60 ] && [ "${high%.0}" = 60 ]; } ||
    { echo "STOP: hold the display at 60 Hz: $A shell settings put system min_refresh_rate 60; $A shell settings put system peak_refresh_rate 60"; return 1; }
}
fixed_rate

# What has to be the same in all steps. On the device: several emulators can have one serial, so its own ID counts too.
boot_id() { $A shell cat /proc/sys/kernel/random/boot_id | tr -d '\r'; }
BOOT=$(boot_id); [ -n "$BOOT" ] || { echo "STOP: the device gives no boot ID"; exit 1; }
same_boot() { [ "$(boot_id)" = "$BOOT" ] || { echo "STOP: the device restarted during this step"; return 1; }; }
identity() {
  echo "base $BASE_SUM"; echo "head $HEAD_SUM"; echo "fling.jar $JAR_SUM"; echo "work times ${WORK_TIMES:-yes}"; echo "boot $BOOT"; echo "pairs $PAIRS"
  echo "device $SERIAL $($A shell 'getprop ro.build.fingerprint; settings get secure android_id; wm size; wm density' | tr -d '\r' | paste -sd' ' -)"
  echo "scripts $(cat "$(dirname "$0")"/{scroll.sh,frames.mjs,work.mjs,judge.mjs,../style-order/verdict.mjs} | shasum -a 256 | cut -d ' ' -f 1)"
}
identity >"$O/identity"
echo "PRIVATE: $O holds the device's own IDs and stays on this machine. A report or an issue gets only the hashes and the Android version."
echo "device sha256=$(grep '^device ' "$O/identity" | shasum -a 256 | cut -d ' ' -f 1)"
passed() { date +%s >"$O/ended"; echo "$STEP" >"$O/passed"; echo "passed: $STEP in $O"; }
same_as() { # <step> <its folder> [what may differ, a|b]
  [ "$(cat "$2/passed" 2>/dev/null)" = "$1" ] || { echo "STOP: $2 is not a $1 step that passed"; exit 1; }
  local other; other=$(diff <(grep -vE "^(${3:-nothing}) " "$2/identity") <(grep -vE "^(${3:-nothing}) " "$O/identity") | sed -nE 's/^> (work times|[^ ]+) .*/\1/p' | paste -sd, -)
  [ -z "$other" ] || { echo "STOP: the $1 step in $2 had another: $other. Repeat the $1 step"; exit 1; }
}
fresh() { # <folder of the control>: the state of a device drifts, so an old control says nothing about this comparison
  local ended age; ended=$(cat "$1/ended" 2>/dev/null) || ended=
  case $ended in '' | *[!0-9]*) echo "STOP: $1 does not say when the control ended. Repeat the control"; exit 1 ;; esac
  age=$(($(date +%s) - ended))
  [ $age -ge 0 ] && [ $age -le 7200 ] || { echo "STOP: the control ended $age s ago, the limit is 7200. Repeat the control"; exit 1; }
  echo "the control ended $age s ago, on the same boot"
}
[ "$STEP" != control ] || same_as work "$9" 'head|boot|pairs'
[ "$STEP" != change ] || { same_as control "$9" head; same_as work "${10}" 'boot|pairs'; fresh "$9"; }

installed() { # <side> <sha256>: what is on the device after an install
  local path at name
  path=$($A shell pm path "$APP" | tr -d '\r' | sed -n 's/^package://p'); at=$($A shell sha256sum "$path" | cut -d ' ' -f 1)
  name=$($A shell dumpsys package "$APP" | tr -d '\r' | sed -nE 's/^ *versionName=(.*)$/\1/p' | head -1)
  echo "installed for $1: sha256=$at versionName=$name"
  [ "$at" = "$2" ] || { echo "STOP: another build is installed"; return 1; }
}
if [ "$STEP" = work ]; then
  for name in base head base-again head-again; do
    side=${name%-again} apk=$BASE want=$BASE_SUM; [ $side = base ] || { apk=$HEAD; want=$HEAD_SUM; }
    node "$HERE/work.mjs" look "$SERIAL" "$apk" "$JAR" "$O/work-$name.json"
    installed $side "$want"
  done
  echo "look at: $O/work-{base,head}-{start,after}.png"
  for side in base head; do
    status=0; node "$HERE/work.mjs" again $side "$O/work-$side.json" "$O/work-$side-again.json" || status=$?
    [ $status != 2 ] || { echo "CANNOT ANSWER: $side cannot be read this way, it differs from itself. This says nothing about the other build"; exit 2; }
    [ $status = 0 ] || exit 1
  done
  status=0; node "$HERE/work.mjs" same "$O/work-base.json" "$O/work-head.json" || status=$?
  [ $status != 2 ] || { echo "CANNOT ANSWER: the two builds do not do the same work"; exit 2; }
  [ $status = 0 ] || { echo "STOP: this step did not pass"; exit 1; }
  passed; exit 0
fi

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
  node "$HERE/judge.mjs" init "$log" || return 1
  for n in $(seq 1 "$PAIRS"); do
    local sides="base head"; [ $((n % 2)) = 1 ] || sides="head base"
    for side in $sides; do
      local apk=$2; [ $side = base ] || apk=$3
      observation "$apk" "$O/$1-$n-$side" $side || return 1
      node "$O/paired-runs.mjs" json "$log" $side $n node "$HERE/judge.mjs" values "$O/$1-$n-$side.json" || return 1
    done
    echo "$1: pair $n of $PAIRS"
  done
}
if [ "$STEP" = control ]; then
  campaign control "$BASE" "$BASE" || { echo "FAIL: the control did not finish"; exit 1; }
  fixed_rate && same_boot || exit 1
  echo "== base against base"
  status=0; node "$HERE/judge.mjs" control "$O/control.jsonl" "$O/control.json" || status=$?
  echo "invalid observations, each repeated: $invalid"
  [ $status != 2 ] || { echo "CANNOT ANSWER: the same build is outside the limits against itself"; exit 2; }
  [ $status = 0 ] || exit 1
  passed; exit 0
fi
campaign change "$BASE" "$HEAD" || { echo "FAIL: the comparison did not finish"; exit 1; }
fixed_rate && same_boot || exit 1
echo "== base against head: whole version, not the host alone"
status=0; node "$HERE/judge.mjs" change "$O/change.jsonl" "$9/control.json" || status=$?
echo "invalid observations, each repeated: $invalid"
exit $status
