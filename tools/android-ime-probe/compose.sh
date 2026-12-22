#!/usr/bin/env bash
# compose.sh <adb serial> <label>   from the repository root after build.sh, with this branch's example app installed (react/keyboard).
# Composed Korean from a test keyboard: a word, single syllables, deletion during composition, another field during composition.
# First in two plain Android fields as the reference, then in BakeNative's controlled `Message` and its `Name`. About 60 s.
# Writes build/ime-compose/<label>-<app>.txt and .png and prints the verdicts. The keyboard used before is set again at the end.
set -eu
A="adb -s $1"; L=$2; P=com.bakenative.imeprobe; B=com.bakenative.examples.brownfield; O=build/ime-compose; mkdir -p $O; code=0
$A install -r build/ime-probe/probe.apk >/dev/null
before=$($A shell settings get secure default_input_method | tr -d '\r')
trap '$A shell ime set "$before" >/dev/null; $A shell ime disable $P/.Compose >/dev/null' EXIT
$A shell settings put secure show_ime_with_hard_keyboard 1
$A shell ime enable $P/.Compose >/dev/null; $A shell ime set $P/.Compose
log() { $A logcat -d -v raw -s ImeCompose:I bn:I AndroidRuntime:E | tr -d '\r'; }
dump() { $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true; $A shell cat /sdcard/kb.xml; }
tap() { $A shell input tap $1; sleep 2; }
script() { # one script of Compose.java
  $A shell am broadcast -n "$P/.Compose\\\$Go" --es run "$1" >/dev/null
  for _ in $(seq 30); do log | grep -qx "== $1" && return; sleep 0.3; done; echo "FAIL: '$1' did not end"; log | tail -5; exit 1
}
check() { # app, first field, second field
  printf '%s' "$(dump)" | node tools/android-ime-probe/compose.mjs texts "$2" "$3" | tee -a "$O/$L-$1.txt"
}
for app in android bakenative; do
  $A shell am force-stop $B; $A logcat -c
  if [ $app = android ]; then $A shell am start -W -n $P/.Fields >/dev/null; sleep 1
  else $A shell am start -W -n $B/.CatalogActivity --es open react/keyboard >/dev/null; sleep 4; fi
  at=$(dump | node tools/android-ime-probe/compose.mjs centers); first=${at%%,*}; second=${at##*,}; echo "== $app, fields at $at" | tee "$O/$L-$app.txt"
  tap "$first"; for s in word syllables delete half; do script $s; done
  tap "$second"; check $app 한글한한 ''
  $A logcat -c; script word; check $app 한글한한 한글
  $A exec-out screencap -p >"$O/$L-$app.png"
  log >>"$O/$L-$app.txt"
  grep -E '^BAD|FATAL' "$O/$L-$app.txt" && code=1 || true
done
[ $code = 0 ] && echo "PASS: both apps have the wanted text after every step" || echo "FAIL. If only bakenative is BAD, it is our fault; if android is BAD too, the script is wrong."
exit $code
