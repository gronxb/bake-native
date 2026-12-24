#!/bin/bash
# chrome.sh <adb serial> <empty folder>: pages.py and read.py lie next to it; needs python3 with Pillow 12.1 or newer
set -u; S=$1; E=$2; P=8979; H=$(cd "$(dirname "$0")" && pwd); A="adb -s $S"; mkdir -p "$E"
python3 "$H/pages.py" "$E/www"; python3 -m http.server $P --bind 127.0.0.1 --directory "$E/www" > "$E/server.log" 2>&1 & W=$!
trap '$A reverse --remove tcp:$P; kill $W' EXIT; sleep 1; $A reverse tcp:$P tcp:$P
{ $A shell getprop ro.build.version.sdk; $A shell dumpsys package com.android.chrome | grep -m1 versionName; $A shell settings get secure navigation_mode; $A shell cmd uimode night; $A shell wm density; $A shell dumpsys window | grep -E "type=(statusBars|navigationBars)" | sort -u; } | tee "$E/device.txt"
show() { $A shell am start -W -a android.intent.action.VIEW -d "http://127.0.0.1:$P/$1.html?$2" -p com.android.chrome > /dev/null; sleep 3; $A exec-out screencap -p > "$E/$1-y$2.png"; }
show 0-none-box 0; read -r -p "Chrome's first-start page? Tap 'Use without an account' and 'No thanks', then press Return " _
for f in "$E"/www/*.html; do n=$(basename "$f" .html); for y in 0 300; do show "$n" $y; done; done
grep -c '" 200' "$E/server.log"; echo "now: python3 read.py '$E' <px of the status bar> <px of the navigation bar>, both from device.txt"
