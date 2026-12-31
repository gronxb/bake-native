#!/bin/sh
# Builds libbakenative.so (native/rust/crates/bake-host-android, with Hermes) with cargo ndk for each
# ABI and copies it, libbakehermes.so, libhermesvm.so and libc++_shared.so (stripped) to
# native/android/bakenative/build/rustJniLibs/<abi>, the :bakenative module's jniLibs.
#
#   BAKE_HERMES_ARTIFACTS  Hermes artifacts (android/<abi>/{libbakehermes,libhermesvm}.so)
#   BAKE_ANDROID_ABIS      comma-separated ABIs: arm64-v8a (default), armeabi-v7a, x86_64 (x86_64 emulators)
#   BAKE_RUST_FAST=1       no fat LTO, 16 codegen units (iteration builds; timings use the default)
#   BAKE_RUST_FEATURES     optional extra bake-host-android Cargo features
#
# Runs with any POSIX sh: macOS, Linux, or Git Bash on Windows.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
rust=$(cd "$here/../../rust" && pwd)
: "${BAKE_HERMES_ARTIFACTS:?set BAKE_HERMES_ARTIFACTS (Hermes build with android/<abi>)}"
export BAKE_HERMES_ARTIFACTS
abi_list="$here/../../../tools/android-abis.ts"
abis=$(node "$abi_list" abi "${BAKE_ANDROID_ABIS:-arm64-v8a}")
api=$(node "$abi_list" api)
target=${CARGO_TARGET_DIR:-$rust/target}
if [ "${BAKE_RUST_FAST:-0}" = 1 ]; then
  export CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16
fi
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*)
    # Git Bash puts its coreutils link (/usr/bin/link) ahead of MSVC's link.exe, which the host
    # build scripts and proc macros link with: name MSVC's explicitly.
    if [ -z "${CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER:-}" ]; then
      msvc_link=$(where.exe link.exe 2>/dev/null | tr -d '\r' | grep -iv 'usr.bin.link' | head -1 || true)
      if [ -n "$msvc_link" ]; then export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER="$msvc_link"; fi
    fi
    ;;
esac
ndk=${ANDROID_NDK_ROOT:-${ANDROID_NDK_HOME:?set ANDROID_NDK_ROOT}}
strip=$(ls "$ndk"/toolchains/llvm/prebuilt/*/bin/llvm-strip* | head -1)
targets=
for abi in $abis; do
  for lib in libbakehermes.so libhermesvm.so libc++_shared.so; do
    [ -f "$BAKE_HERMES_ARTIFACTS/android/$abi/$lib" ] || {
      echo "build-rust.sh: $BAKE_HERMES_ARTIFACTS/android/$abi/$lib is missing (pnpm hermes -- --android)" >&2; exit 1; }
  done
  targets="$targets -t $abi"
done
# shellcheck disable=SC2086 # one -t per ABI
(cd "$rust" && cargo ndk $targets -P "$api" build --release -p bake-host-android --features "hermes${BAKE_RUST_FEATURES:+,$BAKE_RUST_FEATURES}") >&2
rm -rf "$here/build/rustJniLibs"
# The JSI headers of this Hermes, for the app's generated native-view library (Gradle CMake).
rm -rf "$here/build/hermes-include"
if [ -d "$BAKE_HERMES_ARTIFACTS/android/include" ]; then mkdir -p "$here/build" && cp -R "$BAKE_HERMES_ARTIFACTS/android/include" "$here/build/hermes-include"; fi
for abi in $abis; do
  triple=$(node "$abi_list" rust "$abi")
  out="$here/build/rustJniLibs/$abi"
  mkdir -p "$out"
  cp "$target/$triple/release/libbakenative.so" "$out/"
  for lib in libbakehermes.so libhermesvm.so libc++_shared.so; do
    "$strip" --strip-unneeded -o "$out/$lib" "$BAKE_HERMES_ARTIFACTS/android/$abi/$lib"
  done
  ls -la "$out" >&2
done
