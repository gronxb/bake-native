#!/usr/bin/env bash
# host-dialog.sh <adb serial> <label>   from the repository root, with this branch's example app installed (react/keyboard).
# Puts host windows on top of a page whose field has the keyboard: a dialog with its own field, a menu, an alert.
# API 34 first: what it tells the page is the reference for API 28 and 29. About 60 s.
# Writes build/host-dialog/<label>.log (everything), <label>-<step>.png, and prints one row per step.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; O=build/host-dialog; mkdir -p $O; : >"$O/$L-shown.txt"
need_normal_scales
trap '$A shell settings delete global bakenative_host_dialog >/dev/null' EXIT
$A shell settings put secure show_ime_with_hard_keyboard 1
$A shell settings put global bakenative_host_dialog 1
$A shell am force-stop $P; $A logcat -c
$A shell am start -W -n $P/.CatalogActivity --es open react/keyboard >/dev/null
log() { $A logcat -d -v raw -s HostDialog:I bn:I AndroidRuntime:E | tr -d '\r'; }
for s in open dialog-field dialog-field-closed reopen-1 menu menu-closed reopen-2 alert alert-closed reopen-3 hide done; do
  for n in $(seq 40); do log | grep -qx "== $s" && break; [ "$n" -lt 40 ] || { echo "FAIL: step '$s' was not reached"; log | tail -20; exit 1; }; sleep 0.3; done
  [ $s = done ] && break
  sleep 2; echo "$s $($A shell dumpsys input_method | grep -m1 -o 'mInputShown=[a-z]*' || echo mInputShown=unknown)" >>"$O/$L-shown.txt"
  $A exec-out screencap -p >"$O/$L-$s.png"
done
log >"$O/$L.log"
node tools/android-ime-probe/host-dialog.mjs "$O/$L.log" "$O/$L-shown.txt"
