#!/bin/bash
# build.sh <checkout> <out> core|ios|start : builds the bench programs of one checkout into <out>.
# The checkout must be clean. The two bench files are copied in and removed again.
set -euo pipefail
kit=$(cd "$(dirname "$0")" && pwd); src=$(cd "$1" && pwd); mkdir -p "$2"; out=$(cd "$2" && pwd)
cd "$src"; test -z "$(git status --porcelain)" || { echo "$src is not clean" >&2; exit 1; }
rs=native/rust/crates/bake-core/tests/layout_scale.rs; sw=native/uikit-tests/FullCommitBench.swift
test ! -e $rs && test ! -e $sw || { echo "the checkout already has a bench file" >&2; exit 1; }
assets=benchmarks/ios-device/BenchAssets
trap 'cd "$src"; rm -f $rs $sw' EXIT
git rev-parse HEAD | tee "$out/commit"
case "${3-}" in
core)
  cp "$kit/layout_scale.rs" $rs
  cd native/rust
  program() { cargo test --release -p bake-core "$@" --no-run --message-format json | python3 -c 'import json,sys; print([m["executable"] for m in map(json.loads, sys.stdin) if m.get("executable")][-1])'; }
  p=$(program --test layout_scale); cp "$p" "$out/scale"
  p=$(program --lib); cp "$p" "$out/perf"
  ;;
ios)
  # Needs native/hermes/artifacts in the checkout.
  cp "$kit/FullCommitBench.swift" $sw
  BAKE_RUST_SLICES=ios-sim BAKE_RUST_PROFILE=release bash tools/build-rust-apple.sh
  xcodebuild build-for-testing -quiet -scheme BakeNativeKitTests -configuration Release ENABLE_TESTABILITY=YES \
    ONLY_ACTIVE_ARCH=YES ARCHS=arm64 -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/ios"
  # Xcode's injected libraries slow the test down and are not part of the app.
  python3 - "$out"/ios/Build/Products/*.xctestrun <<'P'
import plistlib, sys
def drop(o):
    if isinstance(o, dict):
        o.pop("DYLD_INSERT_LIBRARIES", None)
        o = o.values()
    if not isinstance(o, (str, bytes)) and hasattr(o, "__iter__"):
        for v in o: drop(v)
for p in sys.argv[1:]:
    with open(p, "rb") as f: o = plistlib.load(f)
    drop(o)
    with open(p, "wb") as f: plistlib.dump(o, f)
P
  ;;
start)
  # Needs native/hermes/artifacts, node_modules and the built JS packages (pnpm install && pnpm build).
  test ! -e $assets || { echo "$src/$assets exists, look at it first" >&2; exit 1; }
  trap 'cd "$src"; rm -rf benchmarks/ios-device/BenchAssets' EXIT
  mkdir -p $assets
  export BAKE_HERMES_ARTIFACTS=$PWD/native/hermes/artifacts BAKE_HERMESC=${BAKE_HERMESC:-$PWD/native/hermes/artifacts/bin/hermesc}
  for app in octane:examples/norrow react:examples/norrow/react; do
    (cd "${app#*:}" && node "$src/packages/cli/dist/bake.js" build --target ios)
    cp -R "${app#*:}/dist/ios" "$assets/${app%%:*}-norrow"
    test -s "$assets/${app%%:*}-norrow/app.hbc"
  done
  BAKE_RUST_SLICES=ios-sim BAKE_RUST_PROFILE=release bash tools/build-rust-apple.sh
  (cd benchmarks/ios-device && xcodegen generate)
  xcodebuild -quiet -project benchmarks/ios-device/BakeBenchIOS.xcodeproj -scheme BakeBenchIOS -configuration Release \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/start" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES build
  ditto "$out/start/Build/Products/Release-iphonesimulator/BakeBenchIOS.app" "$out/BakeBenchIOS.app"
  ;;
*) echo "usage: build.sh <checkout> <out> core|ios|start" >&2; exit 2 ;;
esac
echo "built $3 in $out"
