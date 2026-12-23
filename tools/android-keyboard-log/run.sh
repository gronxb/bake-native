#!/usr/bin/env bash
# run.sh <adb serial> <old|new>   from the repository root, app installed, API 30+. In build/android-keyboard it writes <label>-modal.txt and <label>-sheet.txt (3 rounds each).
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; L=$2; P=com.bakenative.examples.brownfield; mkdir -p build/android-keyboard; cd build/android-keyboard
need_normal_scales
$A shell settings put secure show_ime_with_hard_keyboard 1
tap() { # by text or content description
  local xy=''
  for _ in 1 2 3 4 5 6 7 8; do
    $A shell uiautomator dump /sdcard/kb.xml >/dev/null 2>&1 || true
    xy=$($A shell cat /sdcard/kb.xml | node -e 'const s=require("fs").readFileSync(0,"utf8"),w=process.argv[1];for(const n of s.match(/<node [^>]*>/g)??[]){const a=k=>new RegExp(` ${k}="([^"]*)"`).exec(n)?.[1];if([a("text"),a("content-desc"),a("hint")].includes(w)){const b=a("bounds").match(/\d+/g).map(Number);console.log((b[0]+b[2])>>1,(b[1]+b[3])>>1);break}}' "$1")
    [ -n "$xy" ] && break; sleep 1
  done
  [ -n "$xy" ] || { echo "FAIL: not on screen: $1"; exit 1; }
  $A shell input tap $xy
}
ime() { # shown | hidden
  for _ in $(seq 20); do
    s=$($A shell dumpsys input_method | grep -c 'mInputShown=true' || true)
    if { [ "$1" = shown ] && [ "$s" -gt 0 ]; } || { [ "$1" = hidden ] && [ "$s" = 0 ]; }; then sleep 1; return; fi; sleep 0.5
  done; echo "FAIL: keyboard not $1"; exit 1
}
for c in 'modal|Open full modal|Modal note|Full modal open' 'sheet|Open sheet|Sheet note|Sheet dialog open'; do
  IFS='|' read -r name open field title <<<"$c"; : >"$L-$name.txt"
  for round in 1 2 3; do
    $A shell am force-stop $P; $A shell am start -W -n $P/.CatalogActivity --es open react/modal-dialog >/dev/null; sleep 2
    tap "$open"; sleep 1; $A logcat -c
    echo "== round $round show" >>"$L-$name.txt"; tap "$field"; ime shown;  $A logcat -d -v raw -s BakeIme | grep -v '^-' >>"$L-$name.txt" || true
    $A logcat -c
    echo "== round $round hide" >>"$L-$name.txt"; tap "$title"; ime hidden; $A logcat -d -v raw -s BakeIme | grep -v '^-' >>"$L-$name.txt" || true
  done
  echo "$L-$name: $(grep -vc '^==' "$L-$name.txt" || true) events"
done
