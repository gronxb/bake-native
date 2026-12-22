#!/bin/sh
# From a clean comparison checkout with the JS workspace and matching Hermes artifacts ready.
set -eu
case "$#:${1-}:${2-}" in
  2:ios:start|2:ios:probe|2:android:start|2:android:probe) ;;
  *) echo "usage: sh build.sh ios|android start|probe" >&2; exit 2 ;;
esac
case "${BUILDS-}" in
  /*) ;;
  *) echo "export an absolute BUILDS path" >&2; exit 2 ;;
esac
kit=$(cd "$(dirname "$0")" && pwd)
platform=$1
mode=$2
dest="$BUILDS/$(git rev-parse HEAD)"
mkdir -p "$dest"
export BAKE_HERMES_ARTIFACTS="$PWD/native/hermes/artifacts"
export BAKE_HERMESC="${BAKE_HERMESC:-$BAKE_HERMES_ARTIFACTS/bin/hermesc}"
test -x "$BAKE_HERMESC" || { echo "set BAKE_HERMESC to the matching compiler" >&2; exit 1; }
if [ -e "$dest/$mode.app" ] || [ -e "$dest/$mode.apk" ] || [ -e "$dest/$mode.a" ]; then
  echo "use a fresh artifact directory" >&2
  exit 1
fi
node "$kit/stage.ts" "$platform" "$mode"
if [ "$platform" = ios ]; then
  BAKE_RUST_SLICES=ios-sim BAKE_RUST_PROFILE=release sh tools/build-rust-apple.sh
  (cd benchmarks/ios-device && xcodegen generate)
  xcodebuild -quiet -project benchmarks/ios-device/BakeBenchIOS.xcodeproj \
    -scheme BakeBenchIOS -configuration Release -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$dest/$mode-derived" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES build
  ditto "$dest/$mode-derived/Build/Products/Release-iphonesimulator/BakeBenchIOS.app" "$dest/$mode.app"
  cp native/rust/artifacts/BakeNativeRust.xcframework/ios-arm64-simulator/libbake_abi.a "$dest/$mode.a"
else
  BAKE_RUST_FAST=0 BAKE_ANDROID_ABIS=arm64-v8a sh native/android/bakenative/build-rust.sh
  (cd native/android && ./gradlew :bakenative-demo:assembleRelease)
  cp native/android/bakenative-demo/build/outputs/apk/release/bakenative-demo-release.apk "$dest/$mode.apk"
fi
