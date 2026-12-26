#!/bin/bash
# build.sh <checkout> <out> core|ios|boxes|text|kerning|start|scroll : builds the bench programs of one checkout into <out>.
# The checkout must be clean. The two bench files are copied in and removed again.
set -euo pipefail
kit=$(cd "$(dirname "$0")" && pwd); src=$(cd "$1" && pwd); mkdir -p "$2"; out=$(cd "$2" && pwd)
cd "$src"; test -z "$(git status --porcelain)" || { echo "$src is not clean" >&2; exit 1; }
rs=native/rust/crates/bake-core/tests/layout_scale.rs; sw=native/uikit-tests/FullCommitBench.swift
test ! -e $rs && test ! -e $sw || { echo "the checkout already has a bench file" >&2; exit 1; }
assets=benchmarks/ios-device/BenchAssets
# The source of the pages is that of the old side on both sides (#738). PAGES_FROM=own only when the old source does not fit the new version: then
# each change is listed in the report.
PAGES_FROM=${PAGES_FROM:-31b3670504560800c4dc2810bbed1024900addd5}
pages() { # <folder>
  [ "$PAGES_FROM" != own ] || { echo "pages of $1: own source"; return 0; }
  git diff --quiet --diff-filter=AD "$PAGES_FROM" HEAD -- "$1" || { echo "$1 has other files than at $PAGES_FROM" >&2; return 1; }
  git diff --stat HEAD "$PAGES_FROM" -- "$1"
  git archive "$PAGES_FROM" "$1" | tar -xf -
  echo "pages of $1: source of $PAGES_FROM"
}
trap 'cd "$src"; rm -f $rs $sw' EXIT
git rev-parse HEAD | tee "$out/commit"
case "${3-}" in
core)
  cp "$kit/layout_scale.rs" $rs
  cd native/rust
  program() { cargo test --release -p bake-core "$@" --no-run --message-format json | python3 -c 'import json,sys; print([m["executable"] for m in map(json.loads, sys.stdin) if m.get("executable")][-1])'; }
  p=$(program --test layout_scale); cp "$p" "$out/scale"
  p=$(program --lib); cp "$p" "$out/perf"
  # The stand-in for a real host belongs to each commit and runs inside the timed part, so gate.py says whether both sides have the same one.
  rm -rf "$out/mock"; mkdir "$out/mock"; cp "$src"/native/rust/crates/bake-host/src/mock*.rs "$out/mock/"
  ;;
ios|boxes|text|kerning)
  # `boxes`, `text` and `kerning` are `ios` with another test program. Needs native/hermes/artifacts in the checkout. The bench is built alone: other tests use functions of Debug builds, which Release does not have.
  abi=native/rust/crates/bake-abi/src/lib.rs
  trap 'cd "$src"; rm -f $rs $sw; git checkout -q -- native/uikit-tests $abi' EXIT
  case "$3" in ios) bench=FullCommitBench ;; boxes) bench=PlainBoxBench ;; text) bench=TextCommitBench ;; kerning) bench=KerningCommitBench ;; esac
  sw=native/uikit-tests/$bench.swift
  rm -r native/uikit-tests; mkdir native/uikit-tests
  cp "$kit/$bench.swift" $sw
  # Since #907 `root.doc` is an object that lends its pointer. The bench takes the pointer once, before anything is timed; the test holds the root.
  # `boxes` knows only the new form.
  if [ "$3" != boxes ] && [ -e native/uikit/Sources/BakeDocument.swift ]; then
    sed -i '' 's/XCTUnwrap(root\.doc)/XCTUnwrap(root.doc?.use { $0 })/' $sw
    grep -qF 'XCTUnwrap(root.doc?.use { $0 })' $sw
    [ "$3" = text ] || [ "$3" = kerning ] || python3 -I "$kit/use_patch.py" $sw
  fi
  # One more function, called once after the last timed part: the sizes of three types, as the compiler laid them out in this very build.
  cat >> $abi <<'R'

#[unsafe(no_mangle)]
pub extern "C" fn bake_gate_size(of: u32) -> usize {
    match of {
        0 => std::mem::size_of::<bake_core::node::Node>(),
        1 => std::mem::size_of::<bake_core::style::StyleComputed>(),
        2 => std::mem::size_of::<bake_core::style::Applied>(),
        _ => std::mem::size_of::<bake_css::ComputedStyle>(),
    }
}
R
  BAKE_RUST_SLICES=ios-sim BAKE_RUST_PROFILE=release bash tools/build-rust-apple.sh
  BAKE_RUST_PROFILE=release bash "$kit/rustbuild.sh" "$src" > "$out/$3.rust"
  xcodebuild build-for-testing -quiet -scheme BakeNativeKitTests -configuration Release ENABLE_TESTABILITY=YES \
    ONLY_ACTIVE_ARCH=YES ARCHS=arm64 -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/$3"
  # Xcode's injected libraries slow the test down and are not part of the app.
  python3 - "$out/$3"/Build/Products/*.xctestrun <<'P'
import plistlib, sys
def drop(o):
    if isinstance(o, dict):
        o.pop("DYLD_INSERT_LIBRARIES", None)
        o.pop("MallocScribble", None)  # the test scheme sets it since #907 to find use after free; an app never runs with it
        o = o.values()
    if not isinstance(o, (str, bytes)) and hasattr(o, "__iter__"):
        for v in o: drop(v)
for p in sys.argv[1:]:
    with open(p, "rb") as f: o = plistlib.load(f)
    drop(o)
    with open(p, "wb") as f: plistlib.dump(o, f)
P
  ;;
start|scroll)
  # Needs native/hermes/artifacts, node_modules and the built JS packages (pnpm install && pnpm build).
  test ! -e $assets || { echo "$src/$assets exists, look at it first" >&2; exit 1; }
  trap 'cd "$src"; rm -rf benchmarks/ios-device/BenchAssets; git checkout -q -- examples/norrow' EXIT
  mkdir -p $assets
  export BAKE_HERMES_ARTIFACTS=$PWD/native/hermes/artifacts BAKE_HERMESC=${BAKE_HERMESC:-$PWD/native/hermes/artifacts/bin/hermesc}
  if [ "$3" = start ]; then
    apps="octane-norrow:examples/norrow react-norrow:examples/norrow/react"; app=BakeBenchIOS.app
    pages examples/norrow
  else
    lists=benchmarks/apps/bake-native; app=BakeScrollIOS.app; data=benchmarks/.cache/coins.json
    apps="react-coinlist20hz:$lists/coinlist-react" # the Octane list builds on neither side (#562)
    trap 'cd "$src"; rm -rf benchmarks/ios-device/BenchAssets; git checkout -q -- native/uikit benchmarks/ios-device $lists' EXIT
    pages $lists
    python3 "$kit/scroll_patch.py" .
    test -e $data || { mkdir -p benchmarks/.cache; python3 benchmarks/apps/coins.py $data; }
    echo "d583ce23274bb64785250caa204e860701886243df18161d9d57fbf993618033  $data" | shasum -a 256 -c -
  fi
  for a in $apps; do
    (cd "${a#*:}" && node "$src/packages/cli/dist/bake.js" build --target ios)
    cp -R "${a#*:}/dist/ios" "$assets/${a%%:*}"
    test -s "$assets/${a%%:*}/app.hbc"
  done
  BAKE_RUST_SLICES=ios-sim BAKE_RUST_PROFILE=release bash tools/build-rust-apple.sh
  BAKE_RUST_PROFILE=release bash "$kit/rustbuild.sh" "$src" > "$out/$3.rust"
  (cd benchmarks/ios-device && xcodegen generate)
  xcodebuild -quiet -project benchmarks/ios-device/BakeBenchIOS.xcodeproj -scheme BakeBenchIOS -configuration Release \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/$3" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES build
  ditto "$out/$3/Build/Products/Release-iphonesimulator/BakeBenchIOS.app" "$out/$app"
  ;;
*) echo "usage: build.sh <checkout> <out> core|ios|boxes|text|kerning|start|scroll" >&2; exit 2 ;;
esac
echo "built $3 in $out"
