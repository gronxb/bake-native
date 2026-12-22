#!/usr/bin/env bash
# compose.sh <adb serial> <label>   from the repository root after build.sh, with this branch's example app installed (react/keyboard).
# Composed Korean from a test keyboard: a word, single syllables, deleting inside a syllable, moving the cursor during a composition,
# another field during a composition. In plain Android fields as the reference, then in BakeNative: a controlled field (Message),
# a plain field (Name) and a textarea (Notes). About 100 s, FIELDS="Notes" runs only that one.
# Writes build/ime-compose/<label>-<app>.txt and .png, prints the verdicts and compares the two apps call by call.
# The keyboard used before is set again at the end.
set -eu
A="adb -s $1"; L=$2; P=com.bakenative.imeprobe; B=com.bakenative.examples.brownfield; O=build/ime-compose; mkdir -p $O; code=0; WANT=한각나글한한한
$A install -r build/ime-probe/probe.apk >/dev/null
before=$($A shell settings get secure default_input_method | tr -d '\r')
trap '$A shell ime set "$before" >/dev/null; $A shell ime disable $P/.Compose >/dev/null' EXIT
$A shell settings put secure show_ime_with_hard_keyboard 1
$A shell ime enable $P/.Compose >/dev/null; $A shell ime set $P/.Compose
size=$($A shell wm size | tail -1 | grep -o '[0-9]*x[0-9]*'); x=$((${size%x*} / 2)); h=${size#*x}
log() { $A logcat -d -v raw -s ImeCompose:I bn:I AndroidRuntime:E | tr -d '\r'; }
dump() { $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true; $A shell cat /sdcard/kb.xml; }
tap() { # field: its place now, after swiping to it if it is not on the screen
  local at; for _ in 1 2 3 4; do
    at=$(dump | node tools/android-ime-probe/compose.mjs center "$1"); [ -z "$at" ] || break
    $A shell input keyevent 4; sleep 0.5; $A shell input swipe $x $((h * 7 / 10)) $x $((h * 4 / 10)) 300; sleep 1
  done
  [ -n "$at" ] || { echo "FAIL: field $1 was not found"; exit 1; }
  $A shell input tap $at; sleep 1.5
}
script() { # one script of Compose.java
  $A shell am broadcast -n "$P/.Compose\\\$Go" --es run "$1" >/dev/null
  for _ in $(seq 40); do log | grep -qx "== $1" && return; sleep 0.2; done; echo "FAIL: '$1' did not end"; log | tail -5; exit 1
}
for app in android bakenative; do
  $A shell am force-stop $B; out=$O/$L-$app.txt; : >"$out"
  if [ $app = android ]; then $A shell am start -W -n $P/.Fields >/dev/null; sleep 1
  else $A shell am start -W -n $B/.CatalogActivity --es open react/keyboard >/dev/null; sleep 4; fi
  for field in ${FIELDS:-Message Name Notes}; do
    $A logcat -c; echo "== $app $field" >>"$out"
    tap $field; for s in word syllables delete cursor half; do script $s; done
    # Leaves the field in the middle of a composition.
    [ $field = Message ] && tap Name || tap Message
    log >>"$out"; dump | node tools/android-ime-probe/compose.mjs text $field $WANT | tee -a "$out"
  done
  $A exec-out screencap -p >"$O/$L-$app.png"
  grep -E '^BAD|FATAL' "$out" && code=1 || true
done
node tools/android-ime-probe/compose.mjs same "$O/$L-android.txt" "$O/$L-bakenative.txt" || code=1
[ $code = 0 ] && echo "PASS: every field has the wanted text after every step, and both apps agree" || echo "FAIL. If only bakenative is BAD, it is our fault; if android is BAD too, the script is wrong."
exit $code
