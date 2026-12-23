#!/usr/bin/env bash
# window.sh <adb serial> <label>   from the repository root after build.sh, with this branch's example app installed. API 28 and 34.
# adjustResize in the two kinds of window an embedding app can have: `fits` ends at the system bars, `edge` lies behind them.
# In each: the plain Android form, a BakeNative form in a plain ScrollView (react/keyboard with `plain`) and the one that follows the keyboard
# (react/keyboard, which also logs what our keyboard API says). `fits` also shows the embedded card between native views
# (react/offset-card). The field is Company, or Card input, in the lower half. About 110 s.
# Writes build/ime-window/<label>-*.png and .txt and prints one table.
set -eu
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; O=build/ime-window; mkdir -p $O
$A shell settings put secure show_ime_with_hard_keyboard 1
bounds() {
  $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
  $A shell cat /sdcard/kb.xml | node tools/android-ime-probe/window.mjs bounds "$1"
}
SHAPES="plain away-wrap" bash tools/android-ime-probe/form.sh "$1" "$L" >"$O/$L-form-fits.txt" || { cat "$O/$L-form-fits.txt"; exit 1; }
EDGE=1 SHAPES="plain away-wrap" bash tools/android-ime-probe/form.sh "$1" "$L" >"$O/$L-form-edge.txt" || { cat "$O/$L-form-edge.txt"; exit 1; }
for page in fits:react/keyboard:plain fits:react/keyboard fits:react/offset-card edge:react/keyboard:plain edge:react/keyboard; do
  IFS=: read -r kind asset plain <<<"$page"; n=$O/$L-$kind-${asset/\//-}${plain:+-plain}; props=(); [ -z "$plain" ] || props=(--es BakeE2EProps "'{\"plain\":true}'")
  field=Company; [ $asset != react/offset-card ] || field="Card input"
  $A shell am force-stop $P; $A logcat -c
  if [ $kind = fits ]; then $A shell am start -W -n $P/.CatalogActivity --es open $asset --es window fitted ${props[@]+"${props[@]}"} >/dev/null
  else $A shell am start -W -n $P/.PlainHostActivity --es asset $asset --ez edge true ${props[@]+"${props[@]}"} >/dev/null; fi
  sleep 4; closed=$(bounds "$field"); $A exec-out screencap -p >"$n-closed.png"
  [ -n "$closed" ] || { echo "FAIL $kind $asset: $field is not on the screen"; exit 1; }
  set -- $closed; $A shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)); sleep 2.5
  { echo "closed $closed"; echo "open $(bounds "$field")"; echo "shown $($A shell dumpsys input_method | grep -m1 -o 'mInputShown=[a-z]*' || true)"
    echo "keyboard $($A shell dumpsys window windows | node tools/android-ime-probe/window.mjs keyboard)"; } >"$n.txt"
  $A exec-out screencap -p >"$n-open.png"
  $A shell input keyevent 4; sleep 1.5
  $A logcat -d -v raw -s FittedWindow:I PlainHost:I bn:I AndroidRuntime:E | tr -d '\r' | grep -E 'page height|KB |FATAL|Exception' >>"$n.txt" || true
done
node tools/android-ime-probe/window.mjs table "$O/$L"
