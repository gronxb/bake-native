#!/usr/bin/env bash
# alloc.sh <adb serial>   from the root of a checkout of the #557 branch. Memory of a layout without a change, on that device.
# Needs a device of the Mac's ABI and Gradle, no Rust and no Hermes. Prints one line per case; every case but the control must be 0 bytes.
set -eu
A="adb -s $1"
sh native/android/gradlew --project-dir native/android --console=plain :bakenative:assembleDebugAndroidTest | grep -E "^e: |FAILED|BUILD"
$A install -r -t "$(find native/android/bakenative/build/outputs/apk/androidTest -name '*.apk' | head -1)" >/dev/null
$A logcat -c
$A shell am instrument -w -e class com.bakenative.BakeImeAllocationTest com.bakenative.test/androidx.test.runner.AndroidJUnitRunner | tee /dev/stderr | grep -q '^OK (1 test)' && R=passed || R=FAILED
$A logcat -d -v raw -s ImeAlloc | grep -v '^-'
echo "allocation test: $R"
