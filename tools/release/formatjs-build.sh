#!/usr/bin/env bash
# Linux only, in a separate checkout of formatjs/formatjs at formatjs-hermes-intl_v2.3.3.
# Use the upstream SDK cross-toolchains and JSI generation, without BuildBuddy credentials.
set -euo pipefail
script_dir=$(cd "$(dirname "$0")" && pwd)
out=$(realpath -m "$2")
mkdir "$out"
cd "$1"
test "$(git rev-parse HEAD)" = "$FORMATJS_COMMIT"
test "$(tr -d '\r\n' < native/hermes/version.txt)" = 2.3.3
sdk=native/hermes/package
rust=crates/intl_hermes/BUILD.bazel
words=crates/intl_segmenter
git diff --exit-code HEAD -- "$rust" "$sdk/BUILD.bazel" "$sdk/dist.bzl" "$words"
cp "$rust" "$out/rust.bazel"
cp "$sdk/BUILD.bazel" "$out/sdk.bazel"
cp "$sdk/dist.bzl" "$out/dist.bzl"
trap 'cp "$out/rust.bazel" "$rust"; cp "$out/sdk.bazel" "$sdk/BUILD.bazel"; cp "$out/dist.bzl" "$sdk/dist.bzl"; git checkout -q HEAD -- "$words"' EXIT

# Break words between Hangul and digits, Latin or punctuation, as ICU and browsers do.
# The patch brings its own tests; every target takes the library from this one source.
git apply "$script_dir/patches/formatjs-hangul-words.patch"

# Upstream's package rules name :with_compiled_data explicitly, so setting
# //crates/intl_data:compiled=false alone would still ship embedded data.
# Reuse the same NDK runtime inputs for the official :without_compiled_data.
sed -n '/^    compile_data = select({$/,/^    }),$/p' "$rust" > "$out/ndk.bazel"
grep -q static_runtime_lib_aarch64-linux-android "$out/ndk.bazel"
sed -i "/name = \"without_compiled_data\",/r $out/ndk.bazel" "$rust"
sed -i 's|//crates/intl_hermes:with_compiled_data|//crates/intl_hermes:without_compiled_data|g' "$sdk/BUILD.bazel"

# Hermes SDK 2.3.3 has no Windows tarball. Use the same Rust MSVC target as
# upstream's CLI and Python wheels and the SDK's normal size/LTO settings.
cat >> "$sdk/dist.bzl" <<'EOF'

bake_windows_archive, _bake_windows_archive_internal = _with_release_size(with_cfg(native.filegroup)).set(
    "platforms",
    [Label("@rules_rs//rs/platforms:x86_64-pc-windows-msvc")],
).build()
EOF
sed -i '/^    "linux_archive",$/a\    "bake_windows_archive",' "$sdk/BUILD.bazel"
cat >> "$sdk/BUILD.bazel" <<'EOF'

pkg_tar(
    name = "bake_android",
    srcs = [":sdk_sources", ":android_library", ":android_armeabi_v7a_library", ":android_x86_64_library"],
    out = "sdk-android.tar.gz",
    extension = "tar.gz",
)
pkg_tar(
    name = "bake_apple",
    srcs = [":sdk_sources", ":ios_arm64_library", ":ios_sim_arm64_library", ":darwin_library"],
    out = "sdk-apple.tar.gz",
    extension = "tar.gz",
)
bake_windows_archive(
    name = "bake_windows_static_library",
    srcs = ["//crates/intl_hermes:without_compiled_data"],
)
pkg_files(
    name = "bake_windows_library",
    srcs = [":bake_windows_static_library"],
    attributes = pkg_attributes(mode = "0644"),
    renames = {":bake_windows_static_library": "lib/x86_64-pc-windows-msvc/formatjs_intl_hermes.lib"},
)
pkg_tar(
    name = "bake_windows",
    srcs = [":sdk_sources", ":bake_windows_library"],
    out = "sdk-windows.tar.gz",
    extension = "tar.gz",
)
EOF

args=(-c opt --extra_toolchains=@androidndk//:all --jobs=3 --nokeep_going)
bazel test "${args[@]}" --test_output=errors "//$words:intl_segmenter_test"
bazel build "${args[@]}" "//$sdk:bake_android" "//$sdk:bake_apple" "//$sdk:bake_windows" \
  //crates/intl_{pluralrules,listformat,displaynames,numberformat,relativetimeformat}:locale_data
bin=$(bazel info "${args[@]}" bazel-bin)
bazel cquery "${args[@]}" "deps(//$sdk:bake_android + //$sdk:bake_apple + //$sdk:bake_windows)" --output=label > "$out/deps.txt"
grep -q '//crates/intl_hermes:without_compiled_data' "$out/deps.txt"
if grep -E '//crates/intl_[^:]+:(with_compiled_data|compiled_locale_data)\b' "$out/deps.txt"; then
  echo 'Unexpected embedded locale data in SDK dependency graph' >&2
  exit 1
fi

# The notices list what is in the libraries, with the standard library of the Rust version that builds them.
rust_version=$(sed -n '/^toolchains.toolchain($/,/^)$/s/^    version = "\(.*\)",$/\1/p' MODULE.bazel)
rustup toolchain install "$rust_version" --profile minimal --component rust-src
rust_commit=$(rustup run "$rust_version" rustc -vV | sed -n 's/^commit-hash: //p')
test ${#rust_commit} -eq 40

for platform in android apple windows; do
  dir="$out/$platform"
  notices="$out/notices/$platform"
  mkdir -p "$notices"
  bazel cquery "${args[@]}" "deps(//$sdk:bake_$platform)" --output=label > "$notices/all-deps.txt"
  bazel cquery "${args[@]}" --notool_deps "deps(//$sdk:bake_$platform)" --output=label > "$notices/deps.txt"
  mkdir "$dir"
  tar -xzf "$bin/$sdk/sdk-$platform.tar.gz" -C "$dir"
  cmp native/hermes/version.txt "$dir/version.txt"
  test -s "$dir/include/formatjs/hermes/bridge.h"
  test -s "$dir/src/supported_values.cpp"
  test -s "$dir/src/supported_values_of.inc"
  for adapter in locale listformat pluralrules displaynames numberformat relativetimeformat durationformat segmenter; do
    test -s "$dir/src/$adapter.cpp"
    test -s "$dir/src/$adapter.inc"
  done
  case "$platform" in
    android) slices=(aarch64-linux-android armv7-linux-androideabi x86_64-linux-android) ;;
    apple) slices=(aarch64-apple-ios aarch64-apple-ios-sim aarch64-apple-darwin) ;;
    windows) slices=(x86_64-pc-windows-msvc) ;;
  esac
  rustup target add --toolchain "$rust_version" "${slices[@]}"
  for slice in "${slices[@]}"; do
    lib="$dir/lib/$slice/libformatjs_intl_hermes.a"
    if [[ $platform == windows ]]; then
      lib="$dir/lib/$slice/formatjs_intl_hermes.lib"
    fi
    llvm="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
    "$llvm/llvm-ar" t "$lib" > "$notices/members-$slice.txt"
    grep -aq "/rustc/$rust_commit/" "$lib"
    if [[ $platform != android ]]; then
      bash "$script_dir/formatjs-isolate.sh" "$lib" "$llvm" "$out/symbols-$slice"
    fi
    for api in plural list display number relative duration; do
      grep -aq "formatjs_${api}_registry_load" "$lib"
    done
    du -h "$lib"
  done
  if [[ $platform == android ]]; then
    for target in aarch64-linux-android arm-linux-androideabi x86_64-linux-android; do
      for archive in libc++_static.a libc++abi.a; do
        "$llvm/llvm-ar" t "$llvm/../sysroot/usr/lib/$target/$archive"
      done
    done > "$notices/libcxx.txt"
  fi
  node "$script_dir/formatjs-notices.ts" "$platform" "$notices" . "$dir" "$rust_version"
  # Keep the source adapters and the notices. Exclude SDK demos,
  # build files, and unrelated data. Normalize order, times and ownership.
  tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 -C "$dir" \
    -cf - LICENSE.md THIRD_PARTY_NOTICES.{html,json} version.txt src include lib |
    gzip -n -9 > "$out/sdk-$platform.tar.gz"
done
cp "$sdk"/{LICENSE.md,THIRD_PARTY_NOTICES.html} "$out/"
node "$script_dir/formatjs.ts" "$bin" "$out" "$out/packages"
# Guard against a partial export. The pinned five targets generate 2,853
# locale records, or 687 distinct canonical tags across all formatters.
packs=("$out"/packages/data/data-*.json.gz)
test "${#packs[@]}" -eq 687
mkdir "$out/tarballs"
for part in data android apple windows; do
  dir="$out/packages/$part"
  file=$(cd "$dir" && npm pack --ignore-scripts --silent --pack-destination "$out/tarballs")
  archive="$out/tarballs/$file"
  verify="$out/verify-$part"
  mkdir "$verify"
  tar -xzf "$archive" -C "$verify"
  diff -r "$dir" "$verify/package"
  npm stage publish "$archive" --ignore-scripts --access public --tag next --offline --dry-run --json > "$out/$part.json"
done
du -h "$out/tarballs/"*.tgz
sha256sum "$out/packages/data/index.json" "$out/tarballs/"*.tgz
