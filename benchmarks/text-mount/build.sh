#!/bin/bash
# build.sh <checkout> <out> ios|android : the text pages in the bench app of one checkout. See README.md.
# TEXT_PAGES, for example "text-boxes-mount text-boxes-update", builds these pages and no other. Without it: the nine of #532, #1008 and #514.
# The checkout must be clean and have native/hermes/artifacts, node_modules and the built JS packages (pnpm install && pnpm build).
# The page and the counters are the same on both sides. They are put into the checkout and taken out again.
set -euo pipefail
kit=$(cd "$(dirname "$0")" && pwd); src=$(cd "$1" && pwd); mkdir -p "$2"; out=$(cd "$2" && pwd)
case "${3-}" in ios | android) ;; *) echo "usage: build.sh <checkout> <out> ios|android" >&2; exit 2 ;; esac
if [ "$3" = ios ]; then tools="python3 xcodegen xcodebuild"; else tools="perl java"; fi
for tool in node shasum $tools; do command -v $tool >/dev/null || { echo "$tool is not in PATH" >&2; exit 1; }; done
for f in packages/cli/dist/bake.js node_modules native/hermes/artifacts; do test -e "$src/$f" || { echo "$src/$f is missing" >&2; exit 1; }; done
cd "$src"; test -z "$(git status --porcelain)" || { echo "$src is not clean" >&2; exit 1; }
page=examples/bench-scroll; assets=benchmarks/ios-device/BenchAssets; android=examples/android-brownfield
log=native/android/bakenative/src/main/kotlin/com/bakenative/BakeRootBundleAndPrefetch.kt
test ! -e $assets || { echo "$src/$assets exists, look at it first" >&2; exit 1; }
trap 'cd "$src"; rm -rf $assets $page/dist $page/.bake; rm -f $page/src/rows.ts $page/src/boxes.ts; git checkout -q -- $page native/uikit benchmarks/ios-device $log' EXIT
export VITE_BENCH_BLOCKS=${REMOUNT_BLOCKS:-3} # the blocks of the remount pages. android.mjs has to get the same number
case $VITE_BENCH_BLOCKS in 1 | 2 | 3) ;; *) echo "REMOUNT_BLOCKS=$VITE_BENCH_BLOCKS: only 1, 2 or 3" >&2; exit 2 ;; esac
git rev-parse HEAD | tee "$out/commit"; echo $VITE_BENCH_BLOCKS >"$out/blocks"
cp "$kit/page/rows.ts" "$kit/page/boxes.ts" $page/src/
export BAKE_HERMES_ARTIFACTS=$PWD/native/hermes/artifacts BAKE_HERMESC=${BAKE_HERMESC:-$PWD/native/hermes/artifacts/bin/hermesc}

names=(); extras=()
texts="text-wrapped-mount text-wrapped-scroll text-fits-mount text-fits-scroll text-address-mount text-address-scroll text-wrapped-update text-label-remount text-wrapped-remount"
for n in ${TEXT_PAGES:-$texts}; do
  case " $texts text-boxes-mount text-boxes-update text-spans-update " in *" $n "*) ;; *) echo "there is no page $n" >&2; exit 1 ;; esac
  names+=("$n"); case $n in *-remount) issue=514 ;; text-boxes-* | text-spans-*) issue=1017 ;; *) issue=532 ;; esac
  extras+=(--extra "$n|$page|${n//-/ }|#$issue")
done
use() { # <name>: the two settings of App.tsrx, for the next build. Nothing of the page before may stay.
  local rest=${1#text-}; export VITE_BENCH_TEXT=${rest%-*} VITE_BENCH_LIST=plain
  case "${rest#*-}" in scroll) VITE_BENCH_LIST=virtual ;; update) VITE_BENCH_LIST=update ;; remount) VITE_BENCH_LIST=remount ;; esac
  case "$VITE_BENCH_TEXT" in boxes | spans) cp "$kit/page/Boxes.tsrx" $page/src/App.tsrx ;; *) cp "$kit/page/App.tsrx" $page/src/ ;; esac
  rm -rf $page/dist $page/.bake
}
checked() { # <folder of the pages>: no two pages are the same. The file is compared between the two sides.
  (cd "$1" && for n in "${names[@]}"; do test -s "$n/app.hbc"; shasum -a 256 "$n/app.hbc"; done) >"$out/$2-pages.sha256"
  test "$(cut -d ' ' -f 1 "$out/$2-pages.sha256" | sort -u | wc -l)" -eq ${#names[@]} || { echo "two of the pages are the same: $out/$2-pages.sha256" >&2; exit 1; }
}

if [ "$3" = ios ]; then
  python3 "$kit/../gate/scroll_patch.py" .
  mkdir -p $assets
  for n in "${names[@]}"; do
    use "$n"; (cd $page && node "$src/packages/cli/dist/bake.js" build --target ios); cp -R $page/dist/ios "$assets/$n"
  done
  checked $assets ios
  BAKE_RUST_SLICES=ios-sim BAKE_RUST_PROFILE=release bash tools/build-rust-apple.sh
  (cd benchmarks/ios-device && xcodegen generate)
  xcodebuild -quiet -project benchmarks/ios-device/BakeBenchIOS.xcodeproj -scheme BakeBenchIOS -configuration Release \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/ios" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES build
  ditto "$out/ios/Build/Products/Release-iphonesimulator/BakeBenchIOS.app" "$out/BakeTextIOS.app"
else
  # The host logs when the first commit ended, not how long it took: its own number, firstCommitMs, goes into the same line.
  perl -pi -e 's/(layoutMs=\$\{updated\.lastLayoutMs\})"/$1 firstCommitMs=\$firstCommitMs"/' $log
  test "$(grep -c ' firstCommitMs=\$firstCommitMs"' $log)" -eq 1 || { echo "$log has another log line" >&2; exit 1; }
  rm -rf $android/build/react $android/build/octane
  for n in "${names[@]}"; do use "$n"; node $android/make.ts --bundles-only --only "$n" "${extras[@]}"; done
  checked $android/build/octane android
  rm -rf $android/app/build/outputs/apk/release
  node $android/make.ts --skip-bundles --no-run --abis arm64-v8a "${extras[@]}"
  cp $android/app/build/outputs/apk/release/*.apk "$out/text.apk"
fi
echo "built $3 in $out"
