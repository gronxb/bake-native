#!/usr/bin/env bash
# device-tests.sh <adb serial>   from the repository root: the 29 tests of the keyboard with the real window manager and the real keyboard
# (#557). They run in no CI job. The device needs a navigation bar with buttons and an on-screen keyboard. Build the APK first, without a device:
#   sh native/android/gradlew --project-dir native/android -I tools/android-ime-probe/min-sdk-28.init.gradle :bakenative:assembleDebugAndroidTest
# The init script is for a device with Android 9: it sets minSdk 28 for this one build. No build file changes, and nothing that ships does.
# Exit status 0 only when the device itself said "OK (29 tests)". On Android 11 and later some of them are skipped by an assumption; how many is printed.
set -eu
[ $# = 1 ] || { sed -n 2p "$0"; exit 2; }
A="adb -s $1"; APK=native/android/bakenative/build/outputs/apk/androidTest/debug/bakenative-debug-androidTest.apk
[ -f "$APK" ] || { echo "no $APK: build it first"; exit 2; }
scales() { $A shell dumpsys window windows </dev/null | tr -d '\r' | sed -nE 's/.*Animation settings: disabled=(true|false) window=([0-9.]+) transition=([0-9.]+) animator=([0-9.]+).*/disabled=\1 \2 \3 \4/p'; }
S=$(scales); echo "API $($A shell getprop ro.build.version.sdk </dev/null | tr -d '\r'), $(git rev-parse HEAD), animation scales $S"
[ "$S" = "disabled=false 1.0 1.0 1.0" ] || { echo "STOP: the scales in use are not 1"; exit 2; }
$A install -r -t "$APK" </dev/null
P=com.bakenative; C=$P.BakeImeAllocationTest,$P.BakeImeDeviceTest,$P.BakeImeSheetDeviceTest,$P.BakeImeWindowDeviceTest,$P.BakeSafeAreaDeviceTest,$P.BakeImeLateModeDeviceTest,$P.BakeImeBothEndsDeviceTest,$P.ImeMovementCheckTest
OUT=$($A shell am instrument -w -r -e class "$C" $P.test/androidx.test.runner.AndroidJUnitRunner </dev/null | tr -d '\r')
$A uninstall $P.test </dev/null >/dev/null
echo "$OUT" | awk '/^INSTRUMENTATION_STATUS: class=/{sub(/.*class=/,"");c=$0} /^INSTRUMENTATION_STATUS: test=/{sub(/.*test=/,"");t=$0}
  /^INSTRUMENTATION_STATUS_CODE: (0|-[1-4])$/{print ($2==0?"pass":$2==-4||$2==-3?"skipped":"FAILED"), c "." t}'
echo "animation scales after: $(scales)"
if echo "$OUT" | grep -qx 'OK (29 tests)'; then echo "OK (29 tests)"; else echo "$OUT" | tail -40; echo "NOT OK"; exit 1; fi
