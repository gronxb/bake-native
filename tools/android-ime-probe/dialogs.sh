#!/usr/bin/env bash
# dialogs.sh <adb serial> <label>   from the repository root after build.sh. API 28, 29 and 34. No BakeNative in it.
# What does the system tell a plain Android page about the keyboard while a dialog, a menu or an alert is on top of it?
# The reference for host-dialog.sh. About 45 s. Writes build/ime-dialogs/<label>.log and prints one row per step.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; L=$2; P=com.bakenative.imeprobe; O=build/ime-dialogs; mkdir -p $O
need_normal_scales
$A install -r build/ime-probe/probe.apk >/dev/null
$A shell settings put secure show_ime_with_hard_keyboard 1
$A shell am force-stop $P; $A logcat -c; $A shell am start -W -n $P/.Dialogs >/dev/null
log() { $A logcat -d -v raw -s ImeDialogs:I AndroidRuntime:E | tr -d '\r'; }
sleep 38; for _ in $(seq 20); do log | grep -qx '== done' && break; sleep 1; done
log >"$O/$L.log"; node tools/android-ime-probe/dialogs.mjs "$O/$L.log"
