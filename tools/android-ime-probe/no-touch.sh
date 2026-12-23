#!/usr/bin/env bash
# no-touch.sh <adb serial>   from the repository root, with this branch's example app installed. API 28 and 34, about 35 s.
# Does a state update reach the screen when nobody touches it? From onLayout, from a timer (3 s) and from a finished fetch (1.5 s),
# in React, Octane and plain JavaScript. The script sends no input. "called" without a new value on the screen is a missing flush.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; P=com.bakenative.examples.brownfield; code=0
need_normal_scales
for screen in react/no-touch octane/no-touch react/no-touch-plain; do
  $A shell am force-stop $P; $A logcat -c
  $A shell am start -W -n $P/.CatalogActivity --es open $screen >/dev/null; sleep 7
  $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
  text=$($A shell cat /sdcard/kb.xml | grep -o 'NOTOUCH layout [^"]*' | head -1 || true)
  echo "== $screen: ${text:-FAIL: the text is not on the screen}"
  $A logcat -d -v time | tr -d '\r' | grep -E 'NOTOUCH .* called|FATAL EXCEPTION' || true
  case "$text" in *"layout -"* | *"timer -"* | *"fetch -"* | "") code=1 ;; esac
done
[ $code = 0 ] && echo "PASS: all three values are on the screen in every page" || echo "FAIL: a value is missing. If its line 'called' is there, the update was not flushed."
exit $code
