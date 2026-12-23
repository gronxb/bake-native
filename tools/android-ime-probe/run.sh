#!/usr/bin/env bash
# run.sh <adb serial>   from the repository root after build.sh. A floating sheet in each mode: CASES="nothing,sheet pan,sheet resize,sheet". CASES="nothing,lynx pan" runs only those. Writes build/ime-probe/<case>.txt, about 15 s per case.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; P=com.bakenative.imeprobe; cd build/ime-probe; mkdir -p "${OUT:=.}" # OUT: a folder for each device, to run several at once
need_normal_scales
$A install -r probe.apk >/dev/null
$A shell settings put secure show_ime_with_hard_keyboard 1
base='nothing nothing,edge nothing,dialog nothing,sheet'; cases="$base pan pan,dialog resize resize,edge"
for kind in lynx popup screen; do for b in $base nothing,late; do cases="$cases $b,$kind"; done; done
for c in ${CASES:-$cases}; do
  extras="--es mode ${c%%,*}"
  for flag in edge dialog sheet late; do case ",$c," in *,$flag,*) extras="$extras --ez $flag true" ;; esac; done
  for kind in lynx popup screen; do case ",$c," in *,$kind,*) extras="$extras --es second $kind" ;; esac; done
  $A shell am force-stop $P; $A logcat -c
  $A shell am start -W -n $P/.Probe $extras >/dev/null
  sleep 5; $A shell dumpsys input_method | grep -m1 -o 'mInputShown=[a-z]*' >"$OUT/$c.txt" || true
  $A shell dumpsys window windows >"$OUT/$c-windows.txt"
  for _ in $(seq 20); do $A logcat -d -v raw -s ImeProbe | grep -q "== wait-for-back" && break; sleep 0.5; done
  $A shell input keyevent 4; sleep 7
  $A shell dumpsys input_method | grep -m1 -o 'mInputShown=[a-z]*' >>"$OUT/$c.txt" || true
  $A logcat -d -v raw -s ImeProbe:I AndroidRuntime:E | grep -v '^-' >>"$OUT/$c.txt" || true
  echo "== $c"; grep -E 'mInputShown|settled|FOCUS|BACK|FATAL' "$OUT/$c.txt" || echo 'FAIL: no output'
done
