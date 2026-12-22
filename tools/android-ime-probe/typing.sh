#!/usr/bin/env bash
# typing.sh <adb serial>   from the repository root, with this branch's example app installed. API 28 and 34, about 30 s. For #563.
# Does typing bring a field back that was scrolled out of view? octane/keyboard (plain ScrollView) in the window that the keyboard makes
# smaller: focus Company, open the keyboard, move the field off the screen, type two letters.
set -eu
A="adb -s $1"; P=com.bakenative.examples.brownfield
$A shell settings put secure show_ime_with_hard_keyboard 1
# The field with this name, or with the typed text: API 28 lists no hint once there is text.
field() { $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
  for name in Company zq; do $A shell cat /sdcard/kb.xml | node tools/android-ime-probe/window.mjs bounds $name; done | head -1; }
$A shell am force-stop $P; $A shell am start -W -n $P/.CatalogActivity --es open octane/keyboard --es window fitted >/dev/null; sleep 4
at=$(field); [ -n "$at" ] || { echo "FAIL: Company is not on the screen at the start"; exit 1; }
set -- $at; x=$((($1 + $3) / 2)); $A shell input tap $x $((($2 + $4) / 2)); sleep 2.5
top=$($A shell dumpsys window windows | node tools/android-ime-probe/window.mjs keyboard)
shown() { set -- $1; if [ $# = 4 ] && [ $(($4 < top ? $4 - $2 : top - $2)) -gt 20 ]; then echo yes; else echo no; fi; }
[ "$top" != "?" ] && $A shell dumpsys input_method | grep -q mInputShown=true || { echo "FAIL: the keyboard is not open"; exit 1; }
opened=$(field); away=$opened
# Down first (the page's start), then up (its end): one of them leaves Company outside.
for move in "$((top - 500)) $((top - 60))" "$((top - 60)) $((top - 500))" "$((top - 60)) $((top - 500))" "$((top - 60)) $((top - 500))"; do
  [ "$(shown "$away")" = yes ] || break
  set -- $move; $A shell input swipe 20 $1 20 $2 400; sleep 1; away=$(field)
done
echo "keyboard from $top; field with the keyboard: ${opened:-not on the screen}; moved away: ${away:-not on the screen}"
[ "$(shown "$away")" = no ] || { echo "CANNOT ANSWER: the field is still visible after scrolling"; exit 1; }
$A shell input text zq; sleep 1.5; after=$(field)
$A shell cat /sdcard/kb.xml | grep -q 'text="[^"]*zq' && text=yes || text="not seen"
echo "after typing: ${after:-not on the screen}; typed text in the tree: $text"
[ "$(shown "$after")" = yes ] && echo "PASS: typing brings the field back" || { echo "FAIL: the field stays hidden while typing"; exit 1; }
