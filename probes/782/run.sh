#!/usr/bin/env bash
# Two checks for #782 on a device:
#   kept     a host that kept the Back callback of the guide's Activity example, before and after the background
#   replace  films a page that replaces another one, as a pop and as a push, then goes Back once
#
#   node examples/android-brownfield/make.ts --debug --no-run --only screen-stack --abis <abi of the device>
#   adb -s <serial> install -r <the printed APK>
#   probes/782/run.sh <serial> <output folder> [kept|replace]
#
# result.txt: "RESULT" lines say what the kept callback does. A host without it must always pop the page.
# The last line is PASSED or FAILED. "SETUP" means that the run says nothing about the product.
set -euo pipefail
serial=$1
out=$2
part=${3:-all}
app=com.bakenative.examples.brownfield
failed=0
mkdir -p "$out"
: > "$out/result.txt"
on() { adb -s "$serial" "$@" < /dev/null; }
say() { echo "$*" | tee -a "$out/result.txt"; }
shot() { on exec-out screencap -p > "$out/$1.png"; }
setup() {
  say "SETUP: $*"
  shot setup-failed
  exit 1
}

screen() {
  on shell rm -f /sdcard/782.xml
  on shell uiautomator dump /sdcard/782.xml > /dev/null 2>&1 || true
  on shell cat /sdcard/782.xml 2> /dev/null | tr '>' '\n' || true
}

# Taps the middle of the first element that contains $1.
tap() {
  local bounds
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    bounds=$(screen | grep -F "$1" | head -1 |
      sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' || true)
    if [ -n "$bounds" ]; then
      set -- $bounds
      on shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2))
      sleep 2
      return
    fi
    sleep 1
  done
  setup "'$1' is not on the screen"
}

# closed, page (the pushed page is open) or library
state() {
  local activities now
  activities=$(on shell dumpsys activity activities | grep ResumedActivity || true)
  if [[ "$activities" != *Kept782Activity* ]]; then echo closed; return; fi
  now=$(screen)
  if [[ "$now" == *"Photo coast"* || "$now" == *"Photo second"* ]]; then echo page
  elif [[ "$now" == *"Photo library"* ]]; then echo library
  else echo unknown; fi
}

to_front() { on shell am start -W -n $app/.Kept782Activity --ez kept "$1" > /dev/null; }
start() {
  on shell am force-stop $app
  to_front "$1"
}
background() {
  on shell input keyevent KEYCODE_HOME
  sleep 2
  to_front "$1"
  sleep 2
}
open_page() {
  tap "Open coast"
  [ "$(state)" = page ] || setup "the page did not open"
}

# One Back over an open page. $1 says if the host kept its callback, $2 names the step. Sets $now.
back_over_page() {
  on shell input keyevent KEYCODE_BACK
  sleep 2
  now=$(state)
  shot "kept-$1-$2"
  case $now in
    library) say "RESULT kept=$1 $2: Back closed the page" ;;
    closed) say "RESULT kept=$1 $2: Back closed the ACTIVITY over the open page" ;;
    *) say "RESULT kept=$1 $2: neither ($now)" ;;
  esac
  if [ "$1" = false ] && [ "$now" != library ]; then failed=1; fi
}

kept() {
  local kept
  for kept in false true; do
    start $kept
    open_page
    back_over_page $kept 1-fresh
    [ "$now" = library ] || start $kept
    background $kept
    open_page
    back_over_page $kept 2-opened-after-the-background

    start $kept
    open_page
    background $kept
    [ "$(state)" = page ] || setup "the page did not survive the background"
    back_over_page $kept 3-open-during-the-background
  done
}

replace() {
  local how film
  for how in pop push; do
    start false
    open_page
    on shell screenrecord --time-limit 12 /sdcard/782.mp4 &
    film=$!
    sleep 1
    tap "Replace as $how"
    shot "replace-$how-1-second"
    [[ "$(screen)" == *"Photo second"* ]] || { failed=1; say "FAILED: replace as $how did not show the second page"; }
    on shell input keyevent KEYCODE_BACK
    wait $film || true
    on pull /sdcard/782.mp4 "$out/replace-$how.mp4" > /dev/null
    shot "replace-$how-2-after-back"
    if [ "$(state)" = library ]; then say "ok: one Back after replace as $how shows the library"; else
      failed=1
      say "FAILED: one Back after replace as $how shows $(state)"
    fi
  done
  say "Look at both films for a flash of the library or an empty frame. push: the new page slides in for 1 s. pop: the old page fades out in 0.3 s over the new one, which stands still (the pop of a zoom without its photo)."
}

if [ "$part" != replace ]; then kept; fi
if [ "$part" != kept ]; then replace; fi
if [ $failed = 0 ]; then say PASSED; else say FAILED; exit 1; fi
