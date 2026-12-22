#!/usr/bin/env bash
# film.sh <adb serial> <label>   from the repository root, API 28 and 29, needs ffmpeg. Install an example app with the keyboard movement
# below Android 11 first, once for each movement to compare, each with its own label.
# What does a user see while the keyboard opens and closes: is the field covered, is there empty space after closing? BakeNative times its own movement and cannot follow the keyboard's frames.
# Films react/keyboard with the field Company at normal speed and five times slower (SCALES="1 5"): both movements are stretched alike,
# so the slow film shows more pictures of each. About 40 s.
# Writes build/ime-film/<label>-x<scale>-{open,close}.png: the pictures from the first change on, left to right, and their times in .txt.
set -eu
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; O=build/ime-film; mkdir -p $O
$A shell settings put secure show_ime_with_hard_keyboard 1
scale() { for s in animator_duration_scale window_animation_scale; do $A shell settings put global $s "$1"; done; }
trap 'scale 1' EXIT
bounds() {
  $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
  $A shell cat /sdcard/kb.xml | node tools/android-ime-probe/window.mjs bounds Company
}
film() { # name, then the input that starts the movement
  local n="$O/$L-x$scale-$1" span=$((scale * 400 + 200)); shift
  $A shell screenrecord --bit-rate 20000000 --time-limit $((scale > 1 ? 6 : 4)) /sdcard/ime.mp4 & local recorder=$!
  sleep 1.5; $A shell input "$@"; wait $recorder; $A exec-out cat /sdcard/ime.mp4 >"$n.mp4"
  # Only pictures that differ, from the first change on. The times are those of the recording.
  ffmpeg -v info -nostdin -y -i "$n.mp4" -vf "mpdecimate=hi=768:lo=320:frac=0.001,showinfo,scale=216:-2,tile=10x9:padding=4" -fps_mode passthrough -frames:v 1 "$n.png" 2>&1 |
    grep -o 'pts_time:[0-9.]*' | node tools/android-ime-probe/film.mjs "$span" "$scale" | tee "$n.txt"
}
for scale in ${SCALES:-1 5}; do
  scale "$scale"; $A shell am force-stop $P; $A shell am start -W -n $P/.CatalogActivity --es open react/keyboard >/dev/null; sleep 4
  b=$(bounds); [ -n "$b" ] || { echo "FAIL: Company is not on the screen"; exit 1; }
  echo "== $L, $scale times slower. Field closed [$b]"
  # shellcheck disable=SC2086
  set -- $b
  film open tap $((($1 + $3) / 2)) $((($2 + $4) / 2))
  $A shell dumpsys input_method | grep -q 'mInputShown=true' || { echo "FAIL: the keyboard did not open"; exit 1; }
  echo "field open [$(bounds)]"
  film close keyevent 4
done
cat <<END
Look at each .png and report the x1 number for each question (one frame is 17 ms). "none" is an answer too.
  open   From which to which picture does the keyboard cover a part of the field?
         node tools/android-ime-probe/film.mjs covered $O/$L-x1-open.txt <first> <last>
  close  1. The same: does the page come down before the keyboard is gone, so that it covers the field?
         node tools/android-ime-probe/film.mjs covered $O/$L-x1-close.txt <first> <last>
         2. From the picture without the keyboard to the last one before the page rests: is there empty space where the keyboard was?
         node tools/android-ime-probe/film.mjs gap $O/$L-x1-close.txt <first> <last>
The system's delay before the keyboard moves is not stretched, so x5 is only for a closer look.
END
