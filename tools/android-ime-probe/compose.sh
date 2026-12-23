#!/usr/bin/env bash
# compose.sh <adb serial> <label>   from the repository root after build.sh, with this branch's example app installed (react/keyboard).
# Composed Korean from a test keyboard: a word, single syllables, deleting inside a syllable, moving the cursor during a composition,
# another field during a composition. In plain Android fields as the reference, then in BakeNative: a controlled field (Message),
# a plain field (Name) and a textarea (Notes). About 2 minutes, FIELDS="Notes" runs only that one.
# Writes build/ime-compose/<label>-<app>.txt and .png, prints the verdicts and compares the two apps call by call.
# The keyboard used before is set again at the end.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; L=$2; P=com.bakenative.imeprobe; B=com.bakenative.examples.brownfield; O=build/ime-compose; mkdir -p $O; code=0; WANT=한각나글한한한
need_normal_scales
$A install -r build/ime-probe/probe.apk >/dev/null
before=$($A shell settings get secure default_input_method | tr -d '\r')
trap '$A shell ime set "$before" >/dev/null; $A shell ime disable $P/.Compose >/dev/null' EXIT
$A shell settings put secure show_ime_with_hard_keyboard 1
$A shell ime enable $P/.Compose >/dev/null; $A shell ime set $P/.Compose
size=$($A shell wm size | tail -1 | grep -o '[0-9]*x[0-9]*'); x=$((${size%x*} / 2)); h=${size#*x}
log() { $A logcat -d -v raw -s ImeCompose:I bn:I AndroidRuntime:E | tr -d '\r'; }
shown() { $A shell dumpsys input_method | grep -q 'mInputShown=true'; }
dump() { $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true; $A shell cat /sdcard/kb.xml; }
find_field() { # name: leaves its dump in $xml and its middle in $at. Scrolls to it, and closes the keyboard first if one is open.
  for _ in 1 2 3 4 5; do
    xml=$(dump); at=$(node tools/android-ime-probe/compose.mjs center "$1" <<<"$xml"); [ -z "$at" ] || return 0
    if shown; then $A shell input keyevent 4; sleep 1; else $A shell input swipe $x $((h * 7 / 10)) $x $((h * 4 / 10)) 300; sleep 1; fi
  done
  echo "FAIL: field $1 was not found. $(node tools/android-ime-probe/compose.mjs fields <<<"$xml")"; exit 1
}
tap() { find_field "$1"; $A shell input tap $at; sleep 1.5; }
tap_other() { # in the middle of a composition, so nothing may end it before the tap: no Back, no swipe
  shown || { echo "FAIL: the keyboard is not open in the middle of the composition"; exit 1; }
  xml=$(dump); at=$(node tools/android-ime-probe/compose.mjs center "$1" <<<"$xml")
  [ -n "$at" ] || { echo "FAIL: field $1 is not on the screen with the keyboard open. $(node tools/android-ime-probe/compose.mjs fields <<<"$xml")"; exit 1; }
  local before; before=$(log | grep -c 'input starts' || true)
  $A shell input tap $at; sleep 1.5
  [ "$(log | grep -c 'input starts' || true)" -gt "$before" ] || { echo "FAIL: the tap on $1 did not move the keyboard to it"; exit 1; }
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
    if [ $field = Message ]; then tap_other Name; else tap_other Message; fi
    script other; log >>"$out"
    find_field $field; node tools/android-ime-probe/compose.mjs text $field $WANT <<<"$xml" | tee -a "$out"
  done
  $A exec-out screencap -p >"$O/$L-$app.png"
  grep -E '^BAD|FATAL' "$out" && code=1 || true
done
node tools/android-ime-probe/compose.mjs same "$O/$L-android.txt" "$O/$L-bakenative.txt" || code=1
[ $code = 0 ] && echo "PASS: every field has the wanted text after every step, and both apps agree" || echo "FAIL. If only bakenative is BAD, it is our fault; if android is BAD too, the script is wrong."
exit $code
