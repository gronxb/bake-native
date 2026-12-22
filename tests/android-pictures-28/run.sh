#!/bin/sh
# Pictures of filters and a network background on Android 9 (not for merging).
#   sh tests/android-pictures-28/run.sh <adb serial>
# Builds only this app into the Brownfield app, installs it, opens it and saves
# tests/android-pictures-28/build/api<level>.png. Needs what examples/android-brownfield needs.
# Pass --skip-rust as the second argument to reuse a built libbakenative.so.
set -eu
serial=${1:?usage: run.sh <adb serial> [--skip-rust]}
shift
cd "$(dirname "$0")/../.."
app=tests/android-pictures-28
adb=adb
for sdk in "${ANDROID_SDK_ROOT:-}" "${ANDROID_HOME:-}" "$HOME/Library/Android/sdk" "$HOME/Android/Sdk"; do
  if [ -n "$sdk" ] && [ -x "$sdk/platform-tools/adb" ]; then adb=$sdk/platform-tools/adb; break; fi
done
level=$("$adb" -s "$serial" shell getprop ro.build.version.sdk | tr -d '\r')
echo "==> $serial has API $level"
node examples/android-brownfield/make.ts --serial "$serial" --only pictures-28 \
  --extra "pictures-28|$app|Pictures 28|Filters and a network background" "$@"
package=com.bakenative.examples.brownfield
"$adb" -s "$serial" logcat -c
"$adb" -s "$serial" shell am start -W -S -n "$package/$package.CatalogActivity" --es open pictures-28
sleep 10
mkdir -p "$app/build"
"$adb" -s "$serial" exec-out screencap -p >"$app/build/api$level.png"
"$adb" -s "$serial" logcat -d >"$app/build/api$level.log"
if grep -F -e "Process: $package" -e ">>> $package <<<" "$app/build/api$level.log" >&2; then
  echo "error: the app crashed, the picture is not valid: $app/build/api$level.log" >&2
  exit 1
fi
if [ -z "$("$adb" -s "$serial" shell pidof "$package" | tr -d '\r')" ]; then
  echo "error: the app is not running, the picture is not valid: $app/build/api$level.log" >&2
  exit 1
fi
echo "==> $app/build/api$level.png and api$level.log"
