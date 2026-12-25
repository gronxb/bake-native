#!/usr/bin/env bash
# scroll.sh <adb serial> <base.apk> <head.apk> <base commit> <head commit>   from the repository root. Real scrolling frames of react/coin-list (text rows
# with live prices) in the example app of two builds, judged by the scroll adapter of the shared kit (origin/test/553-scroll-adapter).
# Both are release APKs of examples/android-brownfield with the same bundles: make.ts --no-run at the commit before the change and at the change.
#
# Fixed before the first run: first 6 pairs of base against base, report only. Then 12 pairs, alternating which build goes first,
# with at most 10 more missed frames in total and at most 8 pairs whose longest gap is longer on head. One observation is a new
# process, 4 flings to warm up and 8 measured ones, each from the finger's lift for 500 ms: about 240 frames at 60 Hz.
# About 40 s for each observation with its install: 8 minutes for the control, 16 for the comparison.
# Exit status: 0 no large loss, 1 PROFILE or a failed run, 2 CANNOT ANSWER.
set -eu
[ $# = 5 ] && git cat-file -e "$4^{commit}" && git cat-file -e "$5^{commit}" && [ -f "$2" ] && [ -f "$3" ] || { sed -n 2p "$0"; exit 1; }
w() { command -v cygpath >/dev/null && cygpath -m "$1" || echo "$1"; }
KIT=fadfc6794c5b00c1ca6db4c8e8f9071134a7f716; O=build/android-scroll/$(date +%Y%m%d-%H%M%S); mkdir -p "$O"
for f in scroll-adapter paired-runs; do git show $KIT:benchmarks/$f.mjs >"$O/$f.mjs"; done
HERE=$(w "$(cd "$(dirname "$0")" && pwd)")
campaign() { # <name> <apk of base> <apk of head> <pairs> <design>...
  local log=$O/$1.jsonl base=$2 head=$3 pairs=$4; shift 4
  node "$O/scroll-adapter.mjs" init "$log" "$pairs" "$@" >/dev/null
  for n in $(seq "$pairs"); do
    local sides="base head"; [ $((n % 2)) = 1 ] || sides="head base"
    for side in $sides; do
      local apk=$base; [ $side = base ] || apk=$head
      node "$HERE/frames.mjs" "$SERIAL" "$apk" "$O/$(basename "$log" .jsonl)-$n-$side.json"
      node "$O/paired-runs.mjs" json "$log" $side "$n" node "$O/scroll-adapter.mjs" "$O/$(basename "$log" .jsonl)-$n-$side.json" >/dev/null
    done
    echo "$(basename "$log" .jsonl): pair $n of $pairs"
  done
  node "$O/scroll-adapter.mjs" decide "$log" "$pairs" "$@"
}
SERIAL=$1
echo "API $(adb -s "$SERIAL" shell getprop ro.build.version.sdk), $(adb -s "$SERIAL" shell getprop ro.product.model)"
{ echo "base $(git rev-parse "$4") $(shasum -a 256 "$2")"; echo "head $(git rev-parse "$5") $(shasum -a 256 "$3")"; } | tee "$O/builds.txt"
for apk in "$2" "$3"; do node "$HERE/frames.mjs" "$SERIAL" "$apk" --check; done
campaign control "$2" "$2" 6 report
campaign change "$2" "$3" 12 10 8
