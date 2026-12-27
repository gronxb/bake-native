#!/bin/bash
# build.sh <checkout> <out> ios|android : the pages of #1498 in the bench app of one commit. See README.md.
# The checkout must be clean and have native/hermes/artifacts, node_modules and the built JS packages (pnpm install && pnpm build).
# The pages are the same on every side. They are put into the checkout and taken out again.
set -euo pipefail
kit=$(cd "$(dirname "$0")" && pwd); src=$(cd "$1" && pwd); mkdir -p "$2"; out=$(cd "$2" && pwd)
case "${3-}" in ios) names=(text-arabic text-korean) ;; android) names=(text-price text-wrapped text-arabic text-korean) ;;
  *) echo "usage: build.sh <checkout> <out> ios|android" >&2; exit 2 ;; esac
if [ "$3" = ios ]; then tools="xcodegen xcodebuild"; else tools="perl java"; fi
for tool in node shasum $tools; do command -v $tool >/dev/null || { echo "$tool is not in PATH" >&2; exit 1; }; done
for f in packages/cli/dist/bake.js node_modules native/hermes/artifacts; do test -e "$src/$f" || { echo "$src/$f is missing" >&2; exit 1; }; done
cd "$src"; test -z "$(git status --porcelain)" || { echo "$src is not clean" >&2; exit 1; }
page=examples/bench-scroll; assets=benchmarks/ios-device/BenchAssets; android=examples/android-brownfield
log=native/android/bakenative/src/main/kotlin/com/bakenative/BakeRootBundleAndPrefetch.kt
test ! -e $assets || { echo "$src/$assets exists, look at it first" >&2; exit 1; }
trap 'cd "$src"; rm -rf $assets $page/dist $page/.bake; rm -f $page/src/rows.ts; git checkout -q -- $page $log' EXIT
cp "$kit/page/App.tsrx" "$kit/page/rows.ts" $page/src/
export BAKE_HERMES_ARTIFACTS=$PWD/native/hermes/artifacts BAKE_HERMESC=${BAKE_HERMESC:-$PWD/native/hermes/artifacts/bin/hermesc}

use() { export VITE_BENCH_TEXT=${1#text-}; rm -rf $page/dist $page/.bake; } # nothing of the page before may stay
checked() { # <folder of the pages> <page>...: what pairs.mjs compares between the sides
  local pages=$1; shift
  node "$kit/screen.mjs" "$src" "$pages" "${names[@]}"
  (cd "$pages" && for n in "$@"; do test -s "$n/app.hbc"; find "$n" -type f \( -name '*.hbc' -o -name frame.baked \) | LC_ALL=C sort | xargs shasum -a 256; done) >"$out/$target-pages.sha256"
}
target=$3

if [ "$target" = ios ]; then
  mkdir -p $assets
  for n in "${names[@]}"; do
    use "$n"; (cd $page && node "$src/packages/cli/dist/bake.js" build --target ios); cp -R $page/dist/ios "$assets/$n"
  done
  checked $assets "${names[@]}"
  BAKE_RUST_SLICES=ios-sim BAKE_RUST_PROFILE=release bash tools/build-rust-apple.sh
  (cd benchmarks/ios-device && xcodegen generate)
  xcodebuild -quiet -project benchmarks/ios-device/BakeBenchIOS.xcodeproj -scheme BakeBenchIOS -configuration Release \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/ios" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES build
  rm -rf "$out/BakeTextIOS.app"; ditto "$out/ios/Build/Products/Release-iphonesimulator/BakeBenchIOS.app" "$out/BakeTextIOS.app"
  rm -rf "$out/ios" # the app is all that a run needs
else
  # The host logs when the first commit ended, not how long it took: its own number, firstCommitMs, goes into the same line.
  perl -pi -e 's/(layoutMs=\$\{updated\.lastLayoutMs\})"/$1 firstCommitMs=\$firstCommitMs"/' $log
  test "$(grep -c ' firstCommitMs=\$firstCommitMs"' $log)" -eq 1 || { echo "$log has another log line" >&2; exit 1; }
  extras=(); for n in "${names[@]}"; do extras+=(--extra "$n|$page|$n|#1498"); done
  rm -rf $android/build/react $android/build/octane $android/app/build/outputs/apk/release
  for n in "${names[@]}"; do use "$n"; node $android/make.ts --bundles-only --only "$n" "${extras[@]}"; done
  node $android/make.ts --bundles-only --only coin-list "${extras[@]}"
  rm -rf "$out/pages"; mkdir "$out/pages"; cp -R $android/build/octane/text-* $android/build/react/coin-list "$out/pages/"
  checked "$out/pages" "${names[@]}" coin-list
  rm -rf "$out/pages"
  node $android/make.ts --skip-bundles --no-run --abis arm64-v8a "${extras[@]}"
  cp $android/app/build/outputs/apk/release/*.apk "$out/text.apk"
  node "$kit/coins.mjs" "$src" >"$out/tickers.json"
fi
git rev-parse HEAD >"$out/$target-commit" # last: a folder without it is no finished build
echo "built $target at $(cat "$out/$target-commit") in $out"
