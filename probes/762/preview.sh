#!/usr/bin/env bash
# Does a held Back swipe show the page under the pushed one? With and without setPrimaryNavigationFragment (#762).
# Needs an API 34+ emulator with the Brownfield app that has the screen-stack bundle.
# Usage: probes/762/preview.sh <serial> <output folder>
set -euo pipefail
serial=$1
out=$2
app=com.bakenative.examples.brownfield
mkdir -p "$out"
on() { adb -s "$serial" "$@"; }
shot() { on exec-out screencap -p > "$out/$1.png"; }

# Taps the middle of the first element whose text or description contains $1.
tap() {
  local bounds
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    on shell uiautomator dump /sdcard/762.xml > /dev/null 2>&1 || true
    bounds=$(on shell cat /sdcard/762.xml | tr '>' '\n' | grep -F "$1" | head -1 |
      sed -E 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/' || true)
    if [ -n "$bounds" ]; then
      set -- $bounds
      on shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2))
      return
    fi
    sleep 1
  done
  echo "SETUP: '$1' is not on the screen" >&2
  exit 1
}

on shell cmd overlay enable com.android.internal.systemui.navbar.gestural
on shell settings put global enable_back_animation 1
read -r width height < <(on shell wm size | tail -1 | sed -E 's/.*: ([0-9]+)x([0-9]+).*/\1 \2/')
y=$((height / 2))

for primary in false true; do
  on shell am force-stop $app
  on shell am start -W -n $app/.Preview762Activity --ez primary $primary > /dev/null
  tap "Open coast"
  sleep 2
  tap "Open again"
  sleep 2
  shot "primary-$primary-1-page"
  # The finger stays down, so the picture shows the preview and not the end of the gesture.
  on shell input motionevent DOWN 2 $y
  for x in 40 90 150 220 300 $((width / 2)); do on shell input motionevent MOVE "$x" $y; done
  sleep 1
  shot "primary-$primary-2-held"
  on shell input motionevent UP $((width / 2)) $y
  sleep 2
  shot "primary-$primary-3-popped"
  on shell dumpsys activity activities | grep -q "ResumedActivity.*Preview762Activity" ||
    { echo "FAILED: Back closed the activity (primary=$primary)"; exit 1; }
done
echo "Look at the two *-2-held pictures: only primary-true may show the page moving. *-3-popped show the photo page once."
