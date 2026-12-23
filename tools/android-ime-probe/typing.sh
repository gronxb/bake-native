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
# Two letters by taps on the keys. The middle letter row is at 48 % of the keyboard, counted from its top to the navigation bar.
value() { $A shell cat /sdcard/kb.xml | node -e 'const n=(require("fs").readFileSync(0,"utf8").match(/<node [^>]*>/g)??[]).find(n=>/ class="android.widget.EditText"/.test(n)&&/ (text|content-desc|hint)="Company"| resource-id="[^"]*field-company"/.test(n));const t=n&&/ text="([^"]*)"/.exec(n)[1];console.log(n?"["+t+"]":"not in the tree")'; }
size=$($A shell wm size | tr -d '\r' | awk 'END { print $NF }'); wide=${size%x*}; high=${size#*x}
bar=$($A shell dumpsys window windows | tr -d '\r' | node -e 'const w=require("fs").readFileSync(0,"utf8").split(/\n(?= *Window #)/).find(t=>/^ *Window #\d+ Window\{[^}]*NavigationBar/.test(t))??"";const m=/\bm?[Ff]rame=\[-?\d+,(-?\d+)\]\[/.exec(w);console.log(m?m[1]:"")'); bar=${bar:-$high}
y=$((top + (bar - top) * 48 / 100)); before=$(value); echo "text before: $before; keys at y=$y (keyboard $top to $bar)"
$A shell input tap $((wide * 45 / 100)) $y; sleep 0.4; $A shell input tap $((wide * 55 / 100)) $y; sleep 1.5; is_open "CANNOT ANSWER: the keyboard closed while typing"; after=$(field)
text=$(value)
echo "after typing: ${after:-not on the screen}; typed text in the tree: $text"
# Out of view the field may not be in the tree. Then its place decides, but in view its text has to be new.
[ "$(shown "$after")" = no ] || [ "$text" != "$before" ] || { echo "CANNOT ANSWER: the taps typed nothing"; exit 1; }
[ "$(shown "$after")" = yes ] && echo "PASS: typing brings the field back" || { echo "FAIL: the field stays hidden while typing"; exit 1; }
