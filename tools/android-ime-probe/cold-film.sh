#!/usr/bin/env bash
# cold-film.sh <emulator serial> <label>   from the repository root, with this branch's example app installed, needs ffmpeg on the emulator's machine. API 28 and 34, about 60 s.
# How far does the page move after a cold start, from its first picture on? Films the start of react/modal-dialog and of the same Activity
# without a BakeNative root, once with the system's window animations and once without, and follows the button "Open full modal".
# Both pages move alike, and neither without animations: it is the system. Only the BakeNative page moves: it is ours.
# Writes build/cold-film/<label>-<page>-<on|off>.webm and prints one line for each.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; O=build/cold-film; mkdir -p $O; code=0
need_normal_scales
size=$($A shell wm size | tail -1 | grep -o '[0-9]*x[0-9]*'); here=$(pwd -W 2>/dev/null || pwd)
save_scales; trap restore_scales EXIT
for run in on off; do
  if [ $run = on ]; then set_scales 1 1 1; else set_scales 0 0 0; fi
  for page in bakenative plain; do
    n=$O/$L-$page-$run; $A shell am force-stop $P; $A shell input keyevent 3; sleep 1
    # The emulator's own recorder: screenrecord on Android 9 cannot encode here.
    : >"$n.webm"; answer=$($A emu screenrecord start --fps 60 --size "$size" --bit-rate 20000000 --time-limit 7 "$here/$n.webm" 2>&1)
    sleep 1; $A shell am start -n $P/.CatalogActivity --es open react/modal-dialog --es window $page >/dev/null; sleep 5
    $A emu screenrecord stop >/dev/null 2>&1 || true; sleep 1; [ -s "$n.webm" ] || { echo "FAIL: the emulator recorded no film: $answer"; exit 1; }
    $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
    at=$($A shell cat /sdcard/kb.xml | node tools/android-ime-probe/modal-first.mjs place 'Open full modal')
    [ -n "$at" ] && node tools/android-ime-probe/film.mjs follow $n.webm $size $at || { echo "FAIL: $n has no button to follow"; code=1; }
  done
done
exit $code
