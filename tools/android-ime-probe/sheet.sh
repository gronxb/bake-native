#!/usr/bin/env bash
# sheet.sh <adb serial> <label>   from the repository root after sheet-build.sh. API 28, 29, 33 and 34; several devices can run at once.
# 1. What the system tells the windows when a field in a floating sheet opens the keyboard: plain Android, one row per window, 45 s.
# 2. Below API 30, the code before the fix: the page hears "closed" while the keyboard is open. This has to fail.
# 3. This commit: the page's keyboard stays open under the sheet, closes once, and a page field reports again afterwards. About 4 min.
set -eu
. tools/android-ime-probe/scales.sh
A="adb -s $1"; L=$2; O=build/ime-sheet/$L; mkdir -p "$O"; bad=0
need_normal_scales
api=$($A shell getprop ro.build.version.sdk | tr -d '\r'); echo "== API $api"
CASES="nothing,sheet pan,sheet resize,sheet" OUT="../ime-sheet/$L" bash tools/android-ime-probe/run.sh "$1" >"$O/probe.txt"
grep -E '^==|mInputShown|settled' "$O/probe.txt"; ! grep -q 'FAIL\|FATAL' "$O/probe.txt" || bad=1
tests() { # <red or green> [method]
  $A uninstall com.bakenative.test >/dev/null 2>&1 || true
  $A install -r -t "build/ime-sheet/$1.apk" >/dev/null; $A logcat -c
  $A shell am instrument -w -e class "com.bakenative.BakeImeSheetDeviceTest${2:+#$2}" com.bakenative.test/androidx.test.runner.AndroidJUnitRunner | tr -d '\r' >"$O/$1.txt"
  $A logcat -d -v raw -s ImeDevice:I AndroidRuntime:E | tr -d '\r' | grep -E 'sheet |FATAL' | tee "$O/$1.log"
}
if [ "$api" -lt 30 ]; then
  echo "== before the fix"; tests red theSheetFieldTakesOverAndClosesItsKeyboard
  if grep -q 'closed while the keyboard is open' "$O/red.txt"; then echo "red as expected"; else echo "FAIL: the old code is not red for this reason"; tail -5 "$O/red.txt"; bad=1; fi
fi
echo "== this commit"; tests green
if grep -q '^OK (4 tests)' "$O/green.txt"; then echo "PASS: 4 tests"; else echo "FAIL"; grep -E '^[0-9]+\) |Error|Tests run' "$O/green.txt" || tail -5 "$O/green.txt"; bad=1; fi
exit $bad
