#!/usr/bin/env bash
# typing.sh <adb serial>   from the repository root, with this branch's example app installed. API 28 and 34, about 30 s. For #563.
# Does typing bring a field back that was scrolled out of view? react/keyboard-plain (tests/keyboard-plain/react) in the window that the keyboard makes
# smaller: focus Company, open the keyboard, scroll to the end of the form with the page's button End, type two letters.
# The scroll comes from JavaScript, because a drag closes the keyboard and takes the focus away.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; P=com.bakenative.examples.brownfield
need_normal_scales
$A shell settings put secure show_ime_with_hard_keyboard 1
dump() { $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true; }
field() { dump; $A shell cat /sdcard/kb.xml | node tools/android-ime-probe/window.mjs bounds Company; }
is_open() { $A shell dumpsys input_method | grep -q mInputShown=true || { echo "$1"; exit 1; }; }
$A shell am force-stop $P; $A shell am start -W -n $P/.CatalogActivity --es open react/keyboard-plain --es window fitted >/dev/null; sleep 4
at=$(field); [ -n "$at" ] || { echo "FAIL: Company is not on the screen at the start"; exit 1; }
end=$($A shell cat /sdcard/kb.xml | node tools/android-ime-probe/modal-first.mjs place End); [ -n "$end" ] || { echo "FAIL: the button End is not on the screen"; exit 1; }
set -- $at; $A shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)); sleep 2.5
top=$($A shell dumpsys window windows | node tools/android-ime-probe/window.mjs keyboard)
shown() { set -- $1; if [ $# = 4 ] && [ $(($4 < top ? $4 - $2 : top - $2)) -gt 20 ]; then echo yes; else echo no; fi; }
is_open "FAIL: the keyboard is not open"; [ "$top" != "?" ] || { echo "FAIL: the keyboard's edge was not found"; exit 1; }
opened=$(field)
set -- $end; $A shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)); sleep 1.5; away=$(field)
echo "keyboard from $top; field with the keyboard: ${opened:-not on the screen}; after End: ${away:-not on the screen}"
is_open "CANNOT ANSWER: the tap on End closed the keyboard"
[ "$(shown "$away")" = no ] || { echo "CANNOT ANSWER: the field is still visible after scrolling"; exit 1; }
$A shell input text zq; sleep 1.5; is_open "CANNOT ANSWER: the keyboard closed while typing"; after=$(field)
$A shell cat /sdcard/kb.xml | grep -q 'text="[^"]*zq' && text=yes || text="not seen"
echo "after typing: ${after:-not on the screen}; typed text in the tree: $text"
[ "$(shown "$after")" = yes ] && echo "PASS: typing brings the field back" || { echo "FAIL: the field stays hidden while typing"; exit 1; }
