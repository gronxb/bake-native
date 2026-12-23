#!/usr/bin/env bash
# focus-loop.sh <adb serial>   from the repository root, with this branch's example app installed. API 28 and 34, about 60 s.
# Issue 638: does one handler that moves the focus twice hang the app? Each button is pressed in a fresh app.
# React only: an Octane TextInput takes no ref yet (issue 512), so an Octane app cannot do this.
# "Focus A" is the control and must answer. Expected as in Chromium: "+a -a" for "A then blur", "+a -a +b" for "A then B".
# With z typed into Field A, the page takes that field away and mounts Field C with autoFocus: "+a +c".
set -eu
A="adb -s $1"; P=com.bakenative.examples.brownfield; code=0
dump() { $A shell rm -f /sdcard/fl.xml; timeout 12 $A shell uiautomator dump /sdcard/fl.xml >/dev/null 2>&1 || true; $A shell cat /sdcard/fl.xml 2>/dev/null || true; }
for screen in react/focus-loop; do
  while IFS='|' read -r name expected keys; do
    $A shell am force-stop $P </dev/null; $A logcat -c </dev/null
    $A shell am start -W -n $P/.CatalogActivity --es open $screen </dev/null >/dev/null; sleep 3
    at=$(dump </dev/null | grep -o '<node [^>]*>' | grep "content-desc=\"$name\"" | head -1 | sed 's/.* bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/')
    [ -n "$at" ] || { echo "FAIL: $screen: no button \"$name\""; code=1; continue; }
    set -- $at; $A shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)) </dev/null; sleep 3
    # Typed after "Focus A". A key also ends the touch mode, in which Android gives no other field the focus.
    [ -z "${keys:-}" ] || { $A shell input text $keys </dev/null; sleep 3; }
    said=$($A logcat -d </dev/null | tr -d '\r' | grep -o 'FOCUSLOOP .*' || true)
    events=$(printf '%s\n' "$said" | grep -E '^FOCUSLOOP [0-9]+ ' | cut -d' ' -f3 | paste -sd' ' - || true)
    state=$(dump </dev/null | grep -o 'FOCUSLOOP answers [^"]*' | head -1 || true)
    case "$said" in *"press $name"*) ;; *) echo "FAIL: $screen: the press on \"$name\" did not reach the app"; code=1; continue ;; esac
    case "$state" in *"answers yes"*) lives=answers ;; *) lives="HANGS (screen: ${state:-not readable})" ;; esac
    if [ "$lives" = answers ] && [ "$events" = "$expected" ]; then mark=ok; else mark=FAIL; code=1; fi
    echo "$mark: $screen \"$name\"${keys:+, then typed $keys}: $lives; heard: ${events:-nothing}; expected: $expected"
  done <<'CASES'
Focus A|+a
A then blur|+a -a
A then B|+a -a +b
Focus A|+a +c|z
CASES
done
$A shell am force-stop $P
exit $code
