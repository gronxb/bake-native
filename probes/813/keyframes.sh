#!/usr/bin/env bash
# Where a video goes on after its view left the window and came back, with one key frame and with many (#813):
#
#   probes/813/keyframes.sh <serial of an emulator or a device> <abi of it> [output folder]
#
# The screen has no page, so the build needs neither Rust nor Hermes. The run takes about 50 s.
# Passes with 8 RESULT lines and DONE. It measures only: the numbers decide, not the script.
set -euo pipefail
cd "$(dirname "$0")/../.."
serial=${1:?a serial}
abi=${2:?an abi, such as arm64-v8a}
out=${3:-$(mktemp -d)}
app=com.bakenative.demo
mkdir -p "$out"
on() { adb -s "$serial" "$@" < /dev/null; }
sh native/android/gradlew --project-dir native/android :bakenative-demo:assembleDebug "-Pbakenative.abis=$abi" \
  > "$out/gradle.log" 2>&1 || { tail -n 40 "$out/gradle.log"; exit 1; }
on install -r native/android/bakenative-demo/build/outputs/apk/debug/bakenative-demo-debug.apk > /dev/null
on shell am force-stop $app
on logcat -c
on shell am start -W -n $app/.Keyframes813Activity > /dev/null
for _ in $(seq 100); do
  sleep 1
  on logcat -d -s Keyframes813:I AndroidRuntime:E > "$out/log.txt"
  grep -qE "DONE|SETUP|FATAL" "$out/log.txt" && break
done
on shell am force-stop $app
git log -1 --format='%H %s' | tee "$out/result.txt"
grep -oE "(RESULT|SETUP|DONE|FATAL).*" "$out/log.txt" | tee -a "$out/result.txt"
[ "$(grep -c RESULT "$out/result.txt")" = 8 ] && grep -q DONE "$out/result.txt" || { echo "FAILED, no full result"; exit 1; }
