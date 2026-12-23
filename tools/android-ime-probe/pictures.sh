#!/usr/bin/env bash
# pictures.sh <adb serial> <label>   from the repository root. The example app must be installed with
#   sed -i.bak '51s/adjustNothing/adjustResize/' examples/android-brownfield/app/src/main/AndroidManifest.xml
# Use API 28 and one of 30 to 34: from 35 on the example (target SDK 36) is always edge-to-edge.
# react/keyboard with `plain` is the same form in a plain ScrollView; its toolbar stays, it is not part of the form.
# The same form in plain Android is form.sh. The state before the keyboard is *-closed.png.
# Opens the keyboard in three screens and writes build/ime-pictures/<label>-<screen>-{closed,open,back}.png and the window's numbers.
set -eu
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; mkdir -p build/ime-pictures; cd build/ime-pictures
$A shell settings put secure show_ime_with_hard_keyboard 1
bounds() { # by text, hint or content description: left top right bottom
  $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
  $A shell cat /sdcard/kb.xml | node -e 'const s=require("fs").readFileSync(0,"utf8"),w=process.argv[1];for(const n of s.match(/<node [^>]*>/g)??[]){const a=k=>new RegExp(` ${k}="([^"]*)"`).exec(n)?.[1];if(/EditText/.test(a("class"))&&[a("text"),a("content-desc"),a("hint")].includes(w)){console.log(a("bounds").match(/\d+/g).join(" "));break}}' "$1"
}
shot() { $A exec-out screencap -p >"$L-$1.png"; }
# A field fixed to the bottom, a form in a plain ScrollView (field in the lower half), the same form in KeyboardAwareScrollView.
for c in 'octane/keyboard-focus|Raw message' 'react/keyboard|Company|plain' 'react/keyboard|Company'; do
  IFS='|' read -r screen field plain <<<"$c"; name=${screen/\//-}${plain:+-plain}; props=(); [ -z "$plain" ] || props=(--es BakeE2EProps "'{\"plain\":true}'")
  $A shell am force-stop $P; $A shell am start -W -n $P/.CatalogActivity --es open "$screen" ${props[@]+"${props[@]}"} >/dev/null; sleep 4
  b=$(bounds "$field"); [ -n "$b" ] || { echo "FAIL $screen: '$field' is not on the screen"; continue; }
  shot "$name-closed"; set -- $b; $A shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)); sleep 3
  shot "$name-open"; o=$(bounds "$field")
  $A shell dumpsys window windows >"$L-$name-windows.txt"
  echo "$screen: shown=$($A shell dumpsys input_method | grep -m1 -o 'mInputShown=[a-z]*') field closed=[$b] open=[$o] adjust=$(grep -m1 -io 'adjust[=_a-z]*' "$L-$name-windows.txt" || true)"
  $A shell input keyevent 4; sleep 2; shot "$name-back"
done
echo "Look at each *-open.png: is the field completely above the keyboard? Also say if it was in the lower half in *-closed.png."
