#!/usr/bin/env bash
# film.sh <adb serial> <label>   from the repository root after build.sh, API 28 and 29, needs ffmpeg. Install an example app with the
# keyboard movement below Android 11 first, once for each movement to compare, each with its own label.
# BakeNative times its own movement and cannot follow the keyboard's frames. What does a user see of that? For react/keyboard, field Company,
# five runs at normal speed (RUNS), opening and closing: for how many ms does the keyboard cover any part of the field, and how far does the
# field jump at most from one picture to the next? About 100 s.
# The keyboard is the probe's: 240 dp of one dark colour, so its edge can be measured in each picture. The system moves every keyboard alike.
# SLOW=1 films once, five times slower, only to look at: build/ime-film/<label>-slow-{open,close}.png. The delay before the keyboard moves
# is not stretched, so no number comes from it.
# Writes build/ime-film/<label>.txt (every picture) and prints the table.
set -eu
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; I=com.bakenative.imeprobe; O=build/ime-film; mkdir -p $O; F="node tools/android-ime-probe/film.mjs"
$A install -r build/ime-probe/probe.apk >/dev/null
before=$($A shell settings get secure default_input_method | tr -d '\r')
scale() { for s in animator_duration_scale window_animation_scale; do $A shell settings put global $s "$1"; done; }
trap 'scale 1; $A shell ime set "$before" >/dev/null; $A shell ime disable $I/.Compose >/dev/null' EXIT
$A shell settings put secure show_ime_with_hard_keyboard 1
$A shell ime enable $I/.Compose >/dev/null; $A shell ime set $I/.Compose >/dev/null
keys=$(($($A shell wm density | tail -1 | grep -o '[0-9]*') * 240 / 160))
places() { # the label above the field, then the field: left top right bottom of each
  $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
  $A shell cat /sdcard/kb.xml | $F places Company
}
film() { # file, then the input that starts the movement
  local n=$1; shift
  $A shell screenrecord --bit-rate 20000000 --time-limit $((slow > 1 ? 6 : 4)) /sdcard/ime.mp4 & local recorder=$!
  sleep 1.5; $A shell input "$@"; wait $recorder; $A exec-out cat /sdcard/ime.mp4 >"$n.mp4"
}
page() {
  $A shell am force-stop $P; $A shell am start -W -n $P/.CatalogActivity --es open react/keyboard >/dev/null; sleep 4
  closed=$(places); [ -n "$closed" ] || { echo "FAIL: Company and its label are not on the screen"; exit 1; }
  # shellcheck disable=SC2086
  set -- $closed; tap="$((($5 + $7) / 2)) $((($6 + $8) / 2))"
}
if [ "${SLOW:-}" = 1 ]; then
  slow=5; scale 5; page
  film $O/$L-slow-open tap $tap; film $O/$L-slow-close keyevent 4
  for n in $O/$L-slow-open $O/$L-slow-close; do
    ffmpeg -v error -nostdin -y -i $n.mp4 -vf "mpdecimate=hi=768:lo=320:frac=0.001,scale=216:-2,tile=10x9:padding=4" -fps_mode passthrough -frames:v 1 $n.png; echo "look at $n.png"
  done
  exit
fi
slow=1; scale 1; : >"$O/$L.txt"
for run in $(seq "${RUNS:-5}"); do
  page; film $O/$L-open tap $tap
  open=$(places); top=$($A shell dumpsys window windows | node tools/android-ime-probe/window.mjs keyboard)
  $A shell dumpsys input_method | grep -q 'mInputShown=true' || { echo "FAIL: the keyboard did not open"; exit 1; }
  [ -n "$open" ] && [ "$top" != '?' ] || { echo "FAIL: the open field or the keyboard's edge was not found ($open, $top)"; exit 1; }
  film $O/$L-close keyevent 4; end=$(places)
  $A shell dumpsys input_method | grep -q 'mInputShown=true' && { echo "FAIL: the keyboard did not close"; exit 1; }
  # shellcheck disable=SC2086
  { $F measure $O/$L-open.mp4 "open $run" $((top + keys)) $closed $open; $F measure $O/$L-close.mp4 "close $run" $((top + keys)) $open $end; } >>"$O/$L.txt"
done
$F table "$L" "$O/$L.txt"
