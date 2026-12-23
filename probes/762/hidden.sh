#!/usr/bin/env bash
# Does Back skip a root that its host hides as a plain view, or with its dialog, and come back with it (#762)?
# For API 28 too: this branch lowers minSdk to 28, for the run only.
#
#   node examples/android-brownfield/make.ts --debug --no-run --only screen-stack --abis <abi of the device>
#   adb -s <serial> install -r <the printed APK>
#   probes/762/hidden.sh <serial> <output folder>
#
# The last line is PASSED or FAILED. "SETUP" means that the run says nothing about the product.
set -euo pipefail
serial=$1
out=$2
app=com.bakenative.examples.brownfield
failed=0
mkdir -p "$out"
: > "$out/result.txt"
on() { adb -s "$serial" "$@" < /dev/null; }
say() { echo "$*" | tee -a "$out/result.txt"; }
shot() { on exec-out screencap -p > "$out/$1.png"; }

screen() {
  on shell rm -f /sdcard/762.xml
  on shell uiautomator dump /sdcard/762.xml > /dev/null 2>&1 || true
  on shell cat /sdcard/762.xml 2> /dev/null | tr '>' '\n' || true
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
      sleep 1
      return
    fi
    sleep 1
  done
  say "SETUP: '$1' is not on the screen"
  shot setup-failed
  exit 1
}

# The screen must contain $2, and not $3 if it is given. $1 names the step.
expect() {
  local now
  now=$(screen)
  shot "$1"
  if [[ "$now" == *"$2"* && ( -z "${3:-}" || "$now" != *"$3"* ) ]]; then say "ok: $1"; else
    failed=1
    say "FAILED: $1: expected '$2'${3:+ without '$3'}"
  fi
}

back() {
  on shell input keyevent KEYCODE_BACK
  sleep 2
}

start() {
  on shell am force-stop $app
  on shell am start -W -n $app/.Hidden762Activity --ez dialog "$1" > /dev/null
}

start false
n=0
for how in gone invisible; do
  tap "Open coast"
  sleep 1
  expect "card-$how-1-page" "Photo coast"
  tap "Card $how"
  back
  n=$((n + 1))
  expect "card-$how-2-back-goes-to-the-host" "Host backs: $n"
  tap "Card shown"
  expect "card-$how-3-page-is-still-there" "Photo coast"
  back
  expect "card-$how-4-back-pops-the-page" "Host backs: $n" "Photo coast"
done

# While the dialog is shown, Back belongs to its window, so the pop after the return is not asked for here.
start true
tap "Dialog shown"
tap "Open coast"
sleep 1
expect dialog-1-page "Photo coast"
tap "Dialog hidden"
back
expect dialog-2-back-goes-to-the-host "Host backs: 1"
tap "Dialog shown"
expect dialog-3-page-is-still-there "Photo coast"

if [ $failed = 0 ]; then say PASSED; else say FAILED; exit 1; fi
