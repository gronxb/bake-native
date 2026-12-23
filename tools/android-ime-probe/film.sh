#!/usr/bin/env bash
# film.sh <emulator serial> <label>   from the repository root after build.sh, API 28 and 29, needs ffmpeg on the emulator's machine.
# Install an example app with the keyboard movement below Android 11 first, once for each movement to compare, each with its own label.
# OURS=285 when that app's movement takes 285 ms instead of 160.
# What does a user see of BakeNative's own keyboard movement? For react/keyboard, field Company, RUNS=5 each for opening and closing: for how
# many ms does the keyboard cover any part of the field, and how far does the field move at most in one picture of a 60 Hz screen?
# Closing, for how many ms is there empty space after the keyboard is gone, because the page is not down yet (2 px or more)? That is its own table.
# The emulator records too few pictures for 160 ms, so each run is filmed at normal speed and ten times slower. The keyboard follows
# window_animation_scale and our movement animator_duration_scale. What does not get slower is the delay between their starts and the time
# to draw. Both come from Android's own trace at normal speed (ValueAnimator marks each start and end), and the table puts them back in.
# They are measured in TIMES=10 runs, and the table says what their median and their worst give. It says FAIL when one of the two movements
# does not get ten times slower. A second table has the same steps from log lines: the keyboard's window, our helper window, our first moved
# frame. Only the film's test build writes the last two (tag ImeTimes). About 6 minutes.
# The keyboard is the probe's: 240 dp of one dark colour, so its edge can be measured in each picture. The system moves every keyboard alike.
# Writes build/ime-film/<label>.txt (every picture), the last films and traces beside it, and prints the tables.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; I=com.bakenative.imeprobe; O=build/ime-film; mkdir -p $O; F="node tools/android-ime-probe/film.mjs"
need_normal_scales
$A install -r build/ime-probe/probe.apk >/dev/null
before=$($A shell settings get secure default_input_method | tr -d '\r')
scale() { set_scales "$1" 1 "$1"; }
save_scales
trap '$A shell ime set "$before" >/dev/null || true; $A shell ime disable $I/.Compose >/dev/null || true; restore_scales' EXIT
$A shell settings put secure show_ime_with_hard_keyboard 1
$A shell ime enable $I/.Compose >/dev/null; $A shell ime set $I/.Compose >/dev/null
keys=$(($($A shell wm density | tail -1 | grep -o '[0-9]*') * 240 / 160))
size=$($A shell wm size | tail -1 | grep -o '[0-9]*x[0-9]*'); here=$(pwd -W 2>/dev/null || pwd)
places() { # the label above the field, then the field: left top right bottom of each
  $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
  $A shell cat /sdcard/kb.xml | $F places Company
}
film() { # name, seconds, then the input that starts the movement
  local n=$O/$1 seconds=$2 answer=; shift 2; rm -f "$n.webm"; $A logcat -c
  $A shell atrace -b 8192 -t "$seconds" view gfx >"$n.trace" 2>&1 & local tracer=$!
  [ "$filmed" = no ] || answer=$($A emu screenrecord start --fps 60 --size "$size" --bit-rate 20000000 --time-limit "$seconds" "$here/$n.webm" 2>&1)
  sleep 1.5; $A shell input "$@"; wait $tracer; $A logcat -d -v raw -s ImeTimes:I | tr -d '\r' >"$n.log"
  [ "$filmed" = yes ] || return 0
  sleep 1; $A emu screenrecord stop >/dev/null 2>&1 || true
  [ -s "$n.webm" ] || { echo "FAIL: the emulator recorded no film: $answer"; exit 1; }
}
page() {
  $A shell am force-stop $P; $A shell am start -W -n $P/.CatalogActivity --es open react/keyboard >/dev/null; sleep 3
  closed=$(places); [ -n "$closed" ] || { echo "FAIL: Company and its label are not on the screen"; exit 1; }
  pids="$($A shell pidof system_server | tr -d '\r') $($A shell pidof $P | tr -d '\r')"
  # shellcheck disable=SC2086
  set -- $closed; tap="$((($5 + $7) / 2)) $((($6 + $8) / 2))"
}
: >"$O/$L.txt"
for run in $(seq "${TIMES:-10}"); do
  [ "$run" -le "${RUNS:-5}" ] && filmed=yes speeds="1 10" || filmed=no speeds=1
  for slower in $speeds; do
    seconds=$((slower > 1 ? 7 : 4)); scale 1; page; scale $slower; sleep 0.5
    # shellcheck disable=SC2086
    film $L-open-$slower $seconds tap $tap
    open=$(places); top=$($A shell dumpsys window windows | node tools/android-ime-probe/window.mjs keyboard)
    $A shell dumpsys input_method | grep -q 'mInputShown=true' || { echo "FAIL: the keyboard did not open"; exit 1; }
    [ -n "$open" ] && [ "$top" != '?' ] || { echo "FAIL: the open field or the keyboard's edge was not found ($open, $top)"; exit 1; }
    film $L-close-$slower $seconds keyevent 4; end=$(places)
    $A shell dumpsys input_method | grep -q 'mInputShown=true' && { echo "FAIL: the keyboard did not close"; exit 1; }
    # shellcheck disable=SC2086
    {
      $F trace $O/$L-open-$slower.trace open $run $slower "${OURS:-160}" $pids
      $F trace $O/$L-close-$slower.trace close $run $slower "${OURS:-160}" $pids
      $F log $O/$L-open-$slower.log open $run $slower
      $F log $O/$L-close-$slower.log close $run $slower
      [ $filmed = no ] || $F measure $O/$L-open-$slower.webm open $run $slower "$size" $((top + keys)) $closed $open
      [ $filmed = no ] || $F measure $O/$L-close-$slower.webm close $run $slower "$size" $((top + keys)) $open $end
    } >>"$O/$L.txt"
  done
done
$F table "$L" "$O/$L.txt"
