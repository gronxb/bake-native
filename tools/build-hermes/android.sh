#!/usr/bin/env bash
set -euo pipefail

# tools/build-hermes/android.sh [--static]
#   (default)  android/<abi>/{libhermesvm,libbakehermes,libc++_shared}.so: the development host's
#              libraries (native/android/bakenative/build-rust.sh packages them next to the core).
#   --static   android/<abi>/static/libbakehermes.a: the VM (hermesvm_a, jsi, boost_context) and the
#              bridge as one archive built with the static C++ runtime (ANDROID_STL=c++_static),
#              hidden visibility and one section per function, for linking into a single
#              libbakenative.so (tools/build-android-aar).
#   HERMES_ANDROID_ABIS  space- or comma-separated ABIs (default: arm64-v8a x86_64)
static=
for arg in "$@"; do
  case $arg in
    --static) static=1 ;;
    *) echo "android.sh: unknown argument $arg (--static)" >&2; exit 2 ;;
  esac
done

# Host: macOS, Linux, or Windows through Git Bash (MSYS). On Windows CMake, Ninja and the NDK tools
# are native executables, so every path handed to them is a mixed C:/... path (cygpath -m), and
# the host compiler defaults to the MSVC build's hermesc.exe (tools/build-hermes/windows.ps1).
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) windows=1 exe=.exe ;;
  *) windows= exe= ;;
esac
# hostpath <path>: the path as the host's native tools spell it.
hostpath() { if [[ -n "$windows" ]]; then cygpath -m "$1"; else printf %s "$1"; fi; }

root=$(hostpath "$(cd "$(dirname "$0")/../.." && pwd -P)")
if [[ -n "$windows" ]]; then
  default_sdk="${LOCALAPPDATA:-$HOME/AppData/Local}/Android/Sdk"
  default_hermesc="$root/native/hermes/artifacts/windows/x64/hermesc.exe"
elif [[ "$(uname -s)" == Darwin ]]; then
  default_sdk="$HOME/Library/Android/sdk"
  default_hermesc="$root/native/hermes/artifacts/bin/hermesc"
else
  default_sdk="$HOME/Android/Sdk"
  default_hermesc="$root/native/hermes/artifacts/bin/hermesc"
fi
sdk=$(hostpath "${ANDROID_SDK_ROOT:-${ANDROID_HOME:-"$default_sdk"}}")
ANDROID_NDK_ROOT=$(hostpath "${ANDROID_NDK_ROOT:-${ANDROID_NDK_HOME:-"$sdk/ndk/28.2.13676358"}}")
export ANDROID_NDK_ROOT
export ANDROID_NDK_HOME=$ANDROID_NDK_ROOT
# Default: the Apple plugin's Hermes checkout (vendor/hermes, the same pinned commit) and build
# trees next to its own (vendor/build/android-<abi>). HERMES_ANDROID_BUILD_DIR: a private source
# checkout and build trees outside the repository, which several checkouts may share.
if [[ -n "${HERMES_ANDROID_BUILD_DIR:-}" ]]; then
  build=$HERMES_ANDROID_BUILD_DIR
  src_dir=
else
  build="$root/vendor/build"
  src_dir="$root/vendor/hermes"
fi
hermesc=$(hostpath "${BAKE_HERMESC:-"$default_hermesc"}")
jobs=${CMAKE_BUILD_PARALLEL_LEVEL:-$(nproc 2>/dev/null || sysctl -n hw.logicalcpu)}
sdk_cmake="$sdk/cmake/3.22.1/bin"
cmake=${CMAKE:-"$sdk_cmake/cmake$exe"}
sha=$(sed -n 's/.*static let pinnedSHA = "\([0-9a-f]*\)".*/\1/p' \
  "$root/tools/build-hermes/Plugins/BuildHermes/plugin.swift")

if [[ ! -x "$hermesc" ]]; then
  echo "Build the pinned host compiler with pnpm hermes or set BAKE_HERMESC to its path." >&2
  exit 1
fi
hermesc=$(hostpath "$(cd "$(dirname "$hermesc")" && pwd -P)")/$(basename "$hermesc")

mkdir -p "$build"
build=$(hostpath "$(cd "$build" && pwd -P)")
src=${src_dir:-"$build/source"}
if [[ ! -e "$src/.git" ]]; then
  git init -q "$src"
fi
if [[ $(git -C "$src" rev-parse --verify HEAD 2>/dev/null || true) != "$sha" ]]; then
  git -C "$src" fetch -q --depth 1 https://github.com/facebook/hermes.git "$sha"
  git -C "$src" checkout -q --detach FETCH_HEAD
fi
version=$(sed -n 's/.*BYTECODE_VERSION = \([0-9][0-9]*\);/\1/p' \
  "$src/include/hermes/BCGen/HBC/BytecodeVersion.h")
compiler_version=$("$hermesc" -version | tr -d '\r' | sed -n 's/^ *HBC bytecode version: \([0-9][0-9]*\)$/\1/p')
if [[ -z "$version" || "$compiler_version" != "$version" ]]; then
  echo "The pinned Hermes source requires an HBC v$version host compiler: $hermesc" >&2
  exit 1
fi

# Intl: BakeNative's backend over android.icu (tools/build-hermes/intl, docs/design/hermes-intl.md).
# Hermes' CMake builds its Android backend only with fbjni, so a branch for ours goes in first.
node "$root/tools/build-hermes/intl/hermes-cmake.ts" "$src"

# The NDK's prebuilt host tools: darwin-x86_64, linux-x86_64 or windows-x86_64.
llvm=$(ls -d "$ANDROID_NDK_ROOT"/toolchains/llvm/prebuilt/*/bin | head -1)
echo "==> Android Hermes $sha"
# Upstream's Node-API test definitions refer to the CLI target even with its
# test suite disabled. Only bakehermes and its dependencies are built below.
abis=$(printf %s "${HERMES_ANDROID_ABIS:-arm64-v8a x86_64}" | tr ',' ' ')
for abi in $abis; do
  case $abi in arm64-v8a|x86_64) ;; *) echo "android.sh: unsupported ABI $abi (arm64-v8a, x86_64)" >&2; exit 2 ;; esac
  # The static build is a tree of its own: another C++ runtime, visibility and section flags.
  tree=$abi${static:+-static}
  if [[ -n "$src_dir" ]]; then
    dir="$build/android-$tree"
  else
    # A shared directory keeps one source checkout but a CMake tree per checkout: a tree names the
    # CMakeLists.txt of the checkout that configured it, and CMake refuses another one.
    dir="$build/trees/$(printf %s "$root" | { shasum 2>/dev/null || sha1sum; } | cut -c1-12)/$tree"
  fi
  if [[ -n "$static" ]]; then
    # Hidden by default and one section per function and object: the final link keeps only what
    # JNI_OnLoad reaches (--gc-sections) and exports nothing of Hermes or the C++ runtime.
    flags="-fvisibility=hidden -fvisibility-inlines-hidden -ffunction-sections -fdata-sections -DBAKE_INTL_EXPORT="
    mode=(-DANDROID_STL=c++_static -DBAKE_HERMES_STATIC=ON "-DCMAKE_C_FLAGS=$flags" "-DCMAKE_CXX_FLAGS=$flags")
  else
    mode=(-DANDROID_STL=c++_shared)
  fi
  "$cmake" -S "$root/tools/build-hermes/android" -B "$dir" -G Ninja \
    -DCMAKE_MAKE_PROGRAM="$sdk_cmake/ninja$exe" \
    -DCMAKE_TOOLCHAIN_FILE="$ANDROID_NDK_ROOT/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI="$abi" -DANDROID_PLATFORM=android-24 "${mode[@]}" \
    -DCMAKE_BUILD_TYPE=MinSizeRel -DHERMES_SOURCE="$src" -DHERMESC="$hermesc" \
    -DJSI_DIR="$src/API/jsi" \
    -DHERMES_IS_MOBILE_BUILD=ON -DHERMES_IS_ANDROID=OFF \
    -DHERMES_UNICODE_LITE=ON -DHERMES_ENABLE_INTL=ON \
    -DHERMES_INTL_BACKEND_SOURCES="$root/tools/build-hermes/intl/PlatformIntlBake.cpp" \
    -DHERMES_INTL_BACKEND_INCLUDE="$root/tools/build-hermes/intl" \
    -DHERMES_BUILD_SHARED_JSI=OFF -DHERMES_ENABLE_DEBUGGER=OFF \
    -DHERMES_ENABLE_TEST_SUITE=OFF -DHERMES_ENABLE_TOOLS=ON \
    -DHERMES_ENABLE_LIBFUZZER=OFF -DHERMES_ENABLE_FUZZILLI=OFF
  out="$root/native/hermes/artifacts/android/$abi"
  if [[ -n "$static" ]]; then
    "$cmake" --build "$dir" --target bakehermes_a hermesvm_a jsi boost_context --parallel "$jobs"
    # One archive (llvm-ar's MRI script merges archives member by member), debug info stripped.
    mkdir -p "$out/static"
    a="$out/static/libbakehermes.a"
    rm -f "$a"
    {
      echo "create $a"
      for part in libbakehermes_a.a hermes/lib/libhermesvm_a.a hermes/jsi/libjsi.a \
        hermes/external/boost/boost_1_86_0/libs/context/libboost_context.a; do
        [[ -f "$dir/$part" ]] || { echo "android.sh: missing $dir/$part after the static build" >&2; exit 1; }
        echo "addlib $dir/$part"
      done
      echo save
      echo end
    } | "$llvm/llvm-ar" -M
    "$llvm/llvm-strip" --strip-debug "$a"
    echo "==> $a ($(( $(wc -c < "$a") / 1000000 )) MB)"
    continue
  fi
  "$cmake" --build "$dir" --target bakehermes --parallel "$jobs"

  mkdir -p "$out"
  "$llvm/llvm-strip" --strip-unneeded -o "$out/libhermesvm.so" "$dir/hermes/lib/libhermesvm.so"
  "$llvm/llvm-strip" --strip-unneeded -o "$out/libbakehermes.so" "$dir/libbakehermes.so"
  # The shared C++ runtime both link (ANDROID_STL=c++_shared), packaged next to them.
  case $abi in arm64-v8a) triple=aarch64-linux-android ;; x86_64) triple=x86_64-linux-android ;; esac
  "$llvm/llvm-strip" --strip-unneeded -o "$out/libc++_shared.so" "$llvm/../sysroot/usr/lib/$triple/libc++_shared.so"
done
# Both runtime builds compile bake-jsi against this Hermes, even on hosts without Apple artifacts.
inc="$root/native/hermes/artifacts/android/include"
rm -rf "$inc/jsi" "$inc/hermes"
mkdir -p "$inc/jsi" "$inc/hermes/Public"
cp "$src/API/jsi/jsi/"*.h "$inc/jsi/"
cp "$src/API/hermes/"*.h "$inc/hermes/"
cp "$src/public/hermes/Public/"*.h "$inc/hermes/Public/"
