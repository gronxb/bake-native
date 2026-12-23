#!/usr/bin/env bash
# Is what a user typed into a <WebView> still there after a pushed screen, a modal, a tab change and a turn of
# the device in an activity that stays (#776)? Does the page have the size of its box (#803)?
# This branch lowers minSdk to 28, for the run only.
#
#   node examples/android-brownfield/make.ts --debug --no-run --only screen-stack --abis <abi of the device>
#   adb -s <serial> install -r <the printed APK>
#   probes/776/device.sh <serial> <output folder>
#
# For the red run on the old product code, build after:
#   git checkout 0f520fa17 -- native/android/bakenative/src/main
#
# Every case runs, also after a failure. The last line is PASSED or FAILED.
set -euo pipefail
serial=$1
out=$2
app=com.bakenative.examples.brownfield
failed=0
mkdir -p "$out"
: > "$out/result.txt"
on() { adb -s "$serial" "$@" < /dev/null; }
shot() { on exec-out screencap -p > "$out/$1.png"; }
say() { echo "$*" | tee -a "$out/result.txt"; }
fail() { failed=1; say "FAILED: $*"; }
setup() { say "SETUP: $*"; shot setup-failed; exit 1; }

# One element per line.
screen() {
  on shell rm -f /sdcard/776.xml
  on shell uiautomator dump /sdcard/776.xml > /dev/null 2>&1 || true
  on shell cat /sdcard/776.xml 2> /dev/null | tr '>' '\n' || true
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

# What page $1 said last, as "loads=1 id=abc typed=hello".
said() { screen | grep -oE "Page $1: [^\"]*" | head -1 | sed -E 's/^Page .: //; s/ +$//' || true; }

# The bounds of the first element in the dump $1 that contains $2, as "left top right bottom".
bounds() {
  grep -F "$2" <<< "$1" | head -1 |
    sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p' || true
}

# Types $1 into page $2, and closes the keyboard so that it covers no button.
# Android 9 does not name the web view in the dump, so it is found by its place: it lies between the
# line "Page A: …" and the button below it, with the same gap on both sides. On its side the device shows only the
# upper half of the web view: the tab bar covers the rest and the button. The field fills the whole page, so a tap a
# quarter below its top is right there. The gap above it is a tenth of its height (8 and 80 in App.tsx).
type_text() {
  local below="Push screen" now line button height y
  if [ "$2" = B ]; then below="Hide modal"; fi
  for _ in 1 2 3 4 5; do
    now=$(screen)
    line=$(bounds "$now" "Page $2: ")
    button=$(bounds "$now" "$below")
    [ -n "$line" ] && [ -n "$button" ] && break
    sleep 1
  done
  height=$(sizes | sed -nE '1s/.* page [0-9]+x([0-9]+)$/\1/p')
  if [ -z "$line" ] || [ -z "$button$height" ]; then
    setup "cannot find the place of page $2 to type '$1': its line is at '$line', '$below' at '$button'"
  fi
  local -a l b
  read -r -a l <<< "$line"
  if [ -n "$button" ]; then
    read -r -a b <<< "$button"
    if [ $((b[1] - l[3])) -lt 60 ]; then
      setup "no room for page $2 between its line ($line) and '$below' ($button)"
    fi
    y=$(((l[3] + b[1]) / 2))
  else
    y=$((l[3] + height * 35 / 100))
  fi
  # Near the right end, so that the cursor goes behind the text that is there.
  on shell input tap $((l[0] + (l[2] - l[0]) * 9 / 10)) "$y"
  sleep 2
  on shell input text "$1"
  sleep 1
  if on shell dumpsys input_method | grep -q "mInputShown=true"; then
    on shell input keyevent KEYCODE_BACK
    sleep 1
  fi
  # The page reports each input with all of its text. Lost text leaves "$1" alone there, which the checks
  # below find. Without "$1" the input never arrived, and the run cannot tell what the page still has.
  for _ in 1 2 3 4 5; do
    now=$(said "$2")
    [[ "$now" == *"$1" ]] && return
    sleep 1
  done
  setup "'$1' did not reach page $2, which says '$now': no answer about its text"
}

# Page $1 must now say $2. $3 names the step.
expect() {
  local now
  now=$(said "$1")
  shot "$3"
  if [ "$now" = "$2" ]; then say "ok: $3: $now"; else fail "$3: '$now', not '$2'"; fi
}

# A page that has just loaded: its first text goes in, and its id is kept in $id.
first_text() {
  local now
  for _ in 1 2 3 4 5; do
    now=$(said "$1")
    [[ "$now" == loads=1\ id=* ]] && break
    sleep 1
  done
  [[ "$now" == loads=1\ id=* ]] || return 1
  id=$(sed -E 's/.*id=([a-z0-9]+).*/\1/' <<< "$now")
  type_text "$2" "$1"
}

# "box 933x210 page 933x210" for each web view of the activity.
sizes() {
  on shell dumpsys activity top | tr -d '\r' |
    sed -nE 's/.*[. ](BakeWebView|WebView)\{[^ ]+ [^ ]+ [^ ]+ (-?[0-9]+),(-?[0-9]+)-(-?[0-9]+),(-?[0-9]+).*/\1 \2 \3 \4 \5/p' |
    awk '{ printf "%s%s %dx%d", ($1 == "BakeWebView" ? (NR > 1 ? "\n" : "") "box" : " page"), "", $4 - $2, $5 - $3 } END { print "" }'
}

# Turns the device to $1 (0 upright, 1 on its side). The box must get another width, and the page the size of its box.
# $2 names the step.
turn() {
  local before now
  before=$(sizes | head -1)
  on shell settings put system user_rotation "$1"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    sleep 1
    now=$(sizes | head -1)
    [ "${now%% page*}" != "${before%% page*}" ] && break
  done
  sleep 2
  now=$(sizes)
  sizes_ok "$2" "$now"
  if [ "${now%% page*}" = "${before%% page*}" ]; then setup "$2: the box did not get another width: '$before', then '$now'"; fi
}

sizes_ok() {
  if grep -qE '^box ([0-9]+x[0-9]+) page \1$' <<< "$2" && ! grep -qvE '^box ([1-9][0-9]*x[1-9][0-9]*) page \1$' <<< "$2"; then
    say "ok: $1: $(tr '\n' ' ' <<< "$2")"
  else
    fail "$1: the page has not the size of its box: '$2'"
  fi
}

auto=$(on shell settings get system accelerometer_rotation | tr -d '\r')
upright=$(on shell settings get system user_rotation | tr -d '\r')
restore() {
  on shell settings put system user_rotation "${upright/null/0}" || true
  on shell settings put system accelerometer_rotation "${auto/null/0}" || true
}
trap restore EXIT
on shell settings put system accelerometer_rotation 0
on shell settings put system user_rotation 0
sleep 2

on shell am force-stop $app
on logcat -c
on shell am start -W -n $app/.Web776Activity > /dev/null
first_text A one || setup "page A did not load: '$(said A)'"
a=$id
expect A "loads=1 id=$a typed=one" 1-typed
sizes_ok 1-size "$(sizes)"

# More text goes in after each return: the last message alone would also be there after the page died.
tap "Push screen"
shot 2-pushed
tap "Pop screen"
shot 3-popped
type_text two A
expect A "loads=1 id=$a typed=onetwo" 4-popped-and-typed

tap "Next tab"
shot 5-other-tab
tap "First tab"
type_text three A
expect A "loads=1 id=$a typed=onetwothree" 6-tab-back-and-typed

# Page B is made in the page of the root, and its view moves into the window of the modal.
tap "Show modal"
if first_text B modal; then
  expect B "loads=1 id=$id typed=modal" 7-modal-typed
else
  shot 7-modal-typed
  fail "7-modal-typed: page B did not load once: '$(said B)'"
fi
tap "Hide modal"
type_text four A
expect A "loads=1 id=$a typed=onetwothreefour" 8-modal-closed-and-typed

# The activity stays, so the page must stay too: the same id, one load. Only its size is new.
turn 1 9-turned-size
type_text five A
expect A "loads=1 id=$a typed=onetwothreefourfive" 9-turned-and-typed
turn 0 10-turned-back-size
type_text six A
expect A "loads=1 id=$a typed=onetwothreefourfivesix" 10-turned-back-and-typed

# The activity ends: no web view may stay. The collector of a debug app runs on signal 10.
pid=$(on shell pidof $app | tr -d '\r')
on shell input keyevent KEYCODE_BACK
left=
for _ in 1 2 3 4 5 6 7 8 9 10; do
  sleep 2
  on shell run-as $app kill -10 "$pid" || true
  sleep 1
  on shell dumpsys meminfo $app > "$out/meminfo.txt"
  left=$(tr -d '\r' < "$out/meminfo.txt" | sed -nE 's/.*WebViews: +([0-9]+).*/\1/p')
  [ "$left" = 0 ] && break
done
if [ "$left" = 0 ]; then say "ok: 11-end: no web view is left"; else fail "11-end: '$left' web views are left"; fi
[ "$(on shell pidof $app | tr -d '\r')" = "$pid" ] || fail "the process ended during the run"

on logcat -d > "$out/logcat.txt"
if grep -q "FATAL EXCEPTION" "$out/logcat.txt"; then fail "a crash, see logcat.txt"; fi
if [ $failed = 0 ]; then say PASSED; else say FAILED; exit 1; fi
