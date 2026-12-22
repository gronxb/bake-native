#!/usr/bin/env bash
# modal-first.sh <adb serial> <label>   from the repository root, with this branch's example app installed (react/modal-dialog).
# API 28, 34 and one of 35 or newer. Two questions in one cold start:
#   1. Does the full modal draw its first frame with its final size and safe area, and what does onLayout say meanwhile?
#      With times: was onLayout not called, or was it called and only the text on the screen waits (#579)?
#   2. Why does the page still move for a second or two after a cold start? Once as it is and once with window animations off:
#      a movement that the page's own numbers do not have, and that is gone without animations, is the system's animation.
# Writes build/modal-first/<label>-<on|off>.txt and prints the findings. About 60 s.
set -eu
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; O=build/modal-first; mkdir -p $O
SCALES="window_animation_scale transition_animation_scale"; for s in $SCALES; do printf -v "old_$s" %s "$($A shell settings get global $s | tr -d '\r')"; done
restore() { $A shell settings delete global bakenative_draw_log >/dev/null
  for s in $SCALES; do v=old_$s; if [ "${!v}" = null ]; then $A shell settings delete global $s >/dev/null; else $A shell settings put global $s "${!v}"; fi; done; }
trap restore EXIT
$A shell settings put global bakenative_draw_log 1; $A shell settings put secure show_ime_with_hard_keyboard 1
place() { $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true; $A shell cat /sdcard/kb.xml | node tools/android-ime-probe/modal-first.mjs place "$1"; }
center() { set -- $1; echo "$((($1 + $3) / 2)) $((($2 + $4) / 2))"; }
for run in on off; do
  f=$O/$L-$run.txt; for s in $SCALES; do $A shell settings put global $s $([ $run = on ] && echo 1 || echo 0); done
  $A shell am force-stop $P; $A logcat -c
  $A shell am start -n $P/.CatalogActivity --es open react/modal-dialog >/dev/null
  : >"$f"; for _ in 1 2 3 4 5 6; do echo "seen $(place 'Open full modal')" >>"$f"; done
  open=$(sed -n 's/^seen \([0-9].*\)/\1/p' "$f" | tail -1); [ -n "$open" ] || { echo "FAIL: 'Open full modal' was not found"; exit 1; }
  $A shell input tap $(center "$open"); sleep 2
  note=$(place 'Modal note'); [ -n "$note" ] || { echo "FAIL: the modal did not open"; exit 1; }
  echo "text $($A shell cat /sdcard/kb.xml | grep -oE '(full frame|safe top): [^"]*' | tr '\n' ' ')" >>"$f"
  $A shell log -t DrawLog -p i "== typing"; $A shell input tap $(center "$note"); sleep 1; $A shell input text a; sleep 1.5
  $A exec-out screencap -p >"$O/$L-$run.png"
  $A logcat -d -v epoch -s DrawLog:I bn:I AndroidRuntime:E | tr -d '\r' | sed -E 's/^ *([0-9]+)\.([0-9]{3}) .* (DrawLog|bn|AndroidRuntime) *: /@\1\2 /' | grep -E 'draw=|MODAL|== typing|FATAL|Exception' >>"$f" || true
done
node tools/android-ime-probe/modal-first.mjs report "$O/$L-on.txt" "$O/$L-off.txt"
