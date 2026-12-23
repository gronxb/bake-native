#!/bin/sh
# Builds the #711 iOS probe for the simulator: sh tests/fling-probe/ios/build.sh <folder for FlingProbe.app>
set -eu
here=$(cd "$(dirname "$0")" && pwd); repo=$(cd "$here/../../.." && pwd); out=$1
BAKE_RUST_SLICES=ios-sim sh "$repo/tools/build-rust-apple.sh"
rm -rf "$here/App/Bundles"; mkdir -p "$here/App/Bundles" "$out"
for page in page nested list octane; do
  node "$repo/packages/cli/dist/bake.js" build --root "$here/../$page" --target ios
  cp -R "$here/../$page/dist/ios" "$here/App/Bundles/$page"
done
cd "$here"
xcodegen generate -q
xcodebuild -project FlingProbe.xcodeproj -scheme FlingProbe -configuration Release -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/derived" -quiet build
rm -rf "$out/FlingProbe.app"; cp -R "$out/derived/Build/Products/Release-iphonesimulator/FlingProbe.app" "$out/"
