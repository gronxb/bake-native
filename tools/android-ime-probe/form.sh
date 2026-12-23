#!/usr/bin/env bash
# form.sh <adb serial> <label>   from the repository root after build.sh, on API 28 and one of 30 to 34. SHAPES="plain" runs only that, EDGE=1 in a window behind the bars.
# Plain Android as the reference for pictures.sh. Writes build/ime-pictures/<label>-android-<shape>-{closed,open,back}.png and .txt, about 20 s per shape.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; L=$2; P=com.bakenative.imeprobe; mkdir -p build/ime-pictures
need_normal_scales
$A install -r build/ime-probe/probe.apk >/dev/null; cd build/ime-pictures
$A shell settings put secure show_ime_with_hard_keyboard 1
reached() { for _ in $(seq 60); do $A logcat -d -v raw -s ImeForm | grep -q "== $1" && return; sleep 0.3; done; echo "FAIL: '$1' was not reached"; exit 1; }
for s in ${SHAPES:-plain tall away away-wrap}; do
  f="$L-android-$s${EDGE:+-edge}"; $A shell am force-stop $P; $A logcat -c
  $A shell am start -W -n $P/.Form --es shape "$s" ${EDGE:+--ez edge true} >/dev/null
  reached ready; sleep 1; $A exec-out screencap -p >"$f-closed.png"
  reached open; sleep 2.5; $A exec-out screencap -p >"$f-open.png"
  $A shell dumpsys input_method | grep -m1 -o 'mInputShown=[a-z]*' >"$f.txt" || true
  reached back; $A shell input keyevent 4; sleep 2; $A exec-out screencap -p >"$f-back.png"
  reached done; $A logcat -d -v raw -s ImeForm:I AndroidRuntime:E | grep -v '^-' >>"$f.txt" || true
  echo "== $f"; grep -E 'mInputShown|caret line|settled|resized|FATAL' "$f.txt"
done
echo "tall: 'caret line' must be the same on both versions, and its page height at least 560 dp."
echo "mInputShown must be true. Then compare field and caret with height: inside 0..height is visible."
