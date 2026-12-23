#!/usr/bin/env bash
# cold-start.sh <adb serial> <label>   from the repository root, with this branch's example app installed. API 28 and 34, about 40 s.
# Who moves the page after a cold start? The same Activity with a BakeNative page (react/modal-dialog) and with one Android button and no
# BakeNative root, each from a stopped app. Prints where the button is over time and every frame in which the page's numbers changed.
# Only the BakeNative page moves: our code. Both move: the system, or the example app's own space for its bars (its numbers change then).
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; O=build/cold-start; mkdir -p $O
need_normal_scales
trap '$A shell settings delete global bakenative_draw_log >/dev/null' EXIT
$A shell settings put global bakenative_draw_log 1
for page in bakenative plain; do
  f=$O/$L-$page.txt; $A shell am force-stop $P; $A logcat -c
  $A shell am start -n $P/.CatalogActivity --es open react/modal-dialog --es window $page >/dev/null; begin=$(date +%s%N)
  : >"$f"; for _ in 1 2 3 4 5 6 7; do
    $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
    echo "$((($(date +%s%N) - begin) / 1000000)) ms: $($A shell cat /sdcard/kb.xml | node tools/android-ime-probe/modal-first.mjs place 'Open full modal')" >>"$f"
  done
  echo "== $page, button on the screen (time at the end of each look):"; cat "$f"; grep -q ': [0-9]' "$f" || { echo "FAIL: the button was never seen"; exit 1; }
  echo "Frames with other numbers (window > content > page ...):"
  $A logcat -d -v raw -s DrawLog:I AndroidRuntime:E | tr -d '\r' | grep -E '^page|FATAL' | tee -a "$f"
done
