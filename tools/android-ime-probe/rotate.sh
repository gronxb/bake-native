#!/usr/bin/env bash
# rotate.sh <adb serial> <base.apk> <head.apk>   from the repository root, on an emulator with API 30 or later. About 4 minutes.
# The two apps of pr-a-apps.sh, whose application IDs end in the name of the file.
# The size a page is told when the device turns: portrait, landscape, portrait, landscape the other way, portrait. Four pages:
#   react/header-viewport          a native header above the page
#   react/visual-viewport          a page that fills the window; then the same turns with the keyboard open
#   react/visual-viewport fitted   a root that starts below the native bar and ends at the system bars; also with the keyboard
#   react/offset-card              a fixed 280 x 360 card between native views: its measured place against its place on the screen
# The same for both apps. Every reading is taken when two in a row are equal. Exit status: 0 pass, 1 FAIL, 2 CANNOT ANSWER.
set -eu
[ $# = 3 ] && [ -f "$2" ] && [ -f "$3" ] || { sed -n 2p "$0"; exit 1; }
. tools/android-ime-probe/scales.sh
A="adb -s $1"; C=com.bakenative.examples.brownfield; P=$C.base; O=build/ime-rotate/$(date +%Y%m%d-%H%M%S); mkdir -p "$O"; R=tools/android-ime-probe/rotate.mjs
need_normal_scales
api=$($A shell getprop ro.build.version.sdk | tr -d '\r'); [ "$api" -ge 30 ] || { echo "STOP: the base app needs API 30 or later here"; exit 1; }
set_system() { if [ "$2" = null ]; then $A shell settings delete system "$1" >/dev/null; else $A shell settings put system "$1" "$2"; fi; }
auto=$($A shell settings get system accelerometer_rotation | tr -d '\r'); user=$($A shell settings get system user_rotation | tr -d '\r')
trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM
trap 'trap "" HUP INT TERM; $A shell settings put system user_rotation 0; set_system user_rotation "$user"; set_system accelerometer_rotation "$auto"; $A shell am force-stop $P' EXIT
$A shell settings put secure show_ime_with_hard_keyboard 1; $A shell settings put system accelerometer_rotation 0
density=$($A shell wm density | tr -d '\r' | awk 'END { print $NF }')
dump() { $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true; $A shell cat /sdcard/kb.xml; }
settled() { # <page> <rotation>: the reading, once it is the same twice in that rotation
  local last='' now i
  for i in 1 2 3 4 5 6 7 8; do
    now=$(dump | node $R read "$1" "$2" "$density"); [ -z "$now" ] || [ "$now" != "$last" ] || { echo "$now"; return 0; }
    last=$now
  done
  echo "unsettled $last"
}
tap() { # <name of the node>
  local at; at=$(dump | node $R place "$1"); [ -n "$at" ] || { echo "FAIL: '$1' is not on the screen" >&2; exit 1; }
  # shellcheck disable=SC2086
  $A shell input tap $at
}
turns() { # <page> <kind> <out>
  local turn reading
  for turn in 0 1 0 3 0; do
    $A shell settings put system user_rotation $turn
    if [ "$1" = offset-card ]; then settled card $turn >/dev/null; tap "Measure card target"; sleep 0.5; $A shell input keyevent 4; sleep 0.5; fi
    reading=$(settled "$1" $turn); echo "$2 | $turn | $reading" >>"$3"
  done
}
for side in base head; do
  apk=$2; [ $side = base ] || apk=$3; P=$C.$(basename "$apk" .apk); out=$O/$side.txt; : >"$out"
  $A install -r -d "$apk" >/dev/null; $A shell settings put system user_rotation 0; $A logcat -c
  for page in header-viewport visual-viewport visual-viewport:fitted offset-card; do
    name=${page%:*}; window=; [ "$name" = "$page" ] || window="--es window fitted"
    $A shell am force-stop $P
    # shellcheck disable=SC2086
    $A shell am start -W -n $P/$C.CatalogActivity --es open react/$name $window >/dev/null; sleep 4
    turns "$name" "$page" "$out"
    if [ "$name" = visual-viewport ]; then
      tap Message; sleep 2; $A shell dumpsys input_method | grep -q mInputShown=true || { echo "FAIL: the keyboard did not open on $page"; exit 1; }
      turns "$name" "$page+keyboard" "$out"
    fi
  done
  $A logcat -d -v raw -s AndroidRuntime:E | grep -E 'FATAL|Exception' >"$O/$side-crash.txt" && { echo "FAIL: $side crashed"; cat "$O/$side-crash.txt"; exit 1; }
  echo "$side: $(wc -l <"$out") readings"
done
echo "API $api, $O"; node $R judge "$O/base.txt" "$O/head.txt"
