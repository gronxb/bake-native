#!/usr/bin/env bash
# cold-film.sh <adb serial> <label>   from the repository root, with this branch's example app installed, needs ffmpeg. API 28 and 34, about 60 s.
# How far does the page move after a cold start, from its first picture on? Films the start of react/modal-dialog and of the same Activity
# without a BakeNative root, once with the system's window animations and once without, and follows the button "Open full modal".
# Both pages move alike, and neither without animations: it is the system. Only the BakeNative page moves: it is ours.
# Writes build/cold-film/<label>-<page>-<on|off>.mp4 and prints one line for each.
set -eu
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; O=build/cold-film; mkdir -p $O; code=0
SCALES="window_animation_scale transition_animation_scale animator_duration_scale"
for s in $SCALES; do printf -v "old_$s" %s "$($A shell settings get global $s | tr -d '\r')"; done
restore() { for s in $SCALES; do v=old_$s; if [ "${!v}" = null ]; then $A shell settings delete global $s >/dev/null; else $A shell settings put global $s "${!v}"; fi; done; }
trap restore EXIT
for run in on off; do
  for s in $SCALES; do $A shell settings put global $s $([ $run = on ] && echo 1 || echo 0); done
  for page in bakenative plain; do
    n=$O/$L-$page-$run; $A shell am force-stop $P; $A shell input keyevent 3; sleep 1
    $A shell screenrecord --bit-rate 20000000 --time-limit 7 /sdcard/cold.mp4 & recorder=$!
    sleep 1; $A shell am start -n $P/.CatalogActivity --es open react/modal-dialog --es window $page >/dev/null; wait $recorder
    $A exec-out cat /sdcard/cold.mp4 >$n.mp4; $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
    at=$($A shell cat /sdcard/kb.xml | node tools/android-ime-probe/modal-first.mjs place 'Open full modal')
    [ -n "$at" ] && node tools/android-ime-probe/film.mjs follow $n.mp4 $at || { echo "FAIL: $n has no button to follow"; code=1; }
  done
done
exit $code
