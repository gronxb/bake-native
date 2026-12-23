#!/usr/bin/env bash
# field-width.sh <adb serial> <label> [application id]   from the repository root, with an app that has tests/field-width. About 15 s.
# The width of text fields that only their font gives them, and what Android 9 says about the hidden method behind it.
# Compare two labels of one API level: node tools/android-ime-probe/field-width.mjs compare build/field-width/<a>.txt build/field-width/<b>.txt
# A release app on Android 9 gets a log line only for a blocked method. A debuggable one also gets one for each allowed method (light greylist).
# So on Android 9 the debuggable app has to have that line, and it fails without it. A release app only shows that nothing was blocked.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; L=$2; P=${3:-com.bakenative.examples.brownfield}; O=build/field-width; mkdir -p $O
need_normal_scales
$A shell am force-stop $P; $A logcat -c
$A shell am start -W -n $P/com.bakenative.examples.brownfield.CatalogActivity --es open react/field-width >/dev/null; sleep 5
$A shell uiautomator dump /sdcard/fw.xml >/dev/null; $A shell cat /sdcard/fw.xml | node tools/android-ime-probe/field-width.mjs read >"$O/$L.txt"
$A logcat -d | tr -d '\r' >"$O/$L.log"
api=$($A shell getprop ro.build.version.sdk | tr -d '\r'); echo "API $api, $($A shell wm density | tr -d '\r' | tr '\n' ' ')"; cat "$O/$L.txt"
bad=0; node tools/android-ime-probe/field-width.mjs check "$O/$L.txt" || bad=1
grep -q "$P" "$O/$L.log" || { echo "CANNOT ANSWER: the log does not name the app"; bad=1; }
if grep "BakeNative uses its fallback" "$O/$L.log"; then echo "NAMED: the fallback above ran, not the hidden method"; else echo "no fallback"; fi
hidden=$(grep "Accessing hidden" "$O/$L.log" | sed 's/.*Accessing/Accessing/' | sort -u || true)
echo "hidden methods in the log: ${hidden:-none}"
if echo "$hidden" | grep "getTextRunAdvances" | grep -v "light greylist"; then echo "FAIL: the method of the field width is blocked"; bad=1; fi
if [ "$api" -lt 29 ] && $A shell dumpsys package "$P" | grep -q "pkgFlags=.*DEBUGGABLE"; then
  if echo "$hidden" | grep "getTextRunAdvances" | grep -q "light greylist"; then echo "PROVEN: the hidden method ran, and Android allowed it"
  else echo "FAIL: a debuggable app, and no line for getTextRunAdvances"; bad=1; fi
fi
exit $bad
