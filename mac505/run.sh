#!/usr/bin/env bash
# #505 steps 1 and 2 on a Mac: static Hermes for both phone ABIs, then small C++ programs. No cargo, no Gradle, no QEMU.
#   run.sh [--check] <bake-native checkout with vendor/hermes>
# Everything is written to ./work beside this script, which must not exist. Nothing in the checkout changes.
# Starts at 36 GB free and is ended below 30 GB, in every step (guard.sh). Start it only when nothing else builds.
set -euo pipefail
check=; [ "${1:-}" = --check ] && { check=1; shift; }
here=$(cd "$(dirname "$0")" && pwd -P); wt=$(cd "${1:?checkout missing}" && pwd -P); own=$here/work; art=$own/artifacts
inner=${I505_INNER:-}
free() { df -Pk "$here" | awk 'NR==2{print int($4/1048576)}'; }
die() { echo "STOP: $*" >&2; exit 1; }
sdk=${ANDROID_HOME:-$HOME/Library/Android/sdk}; ndk=$sdk/ndk/28.2.13676358; cm=$sdk/cmake/3.22.1/bin
[ -z "$inner" ] && [ -e "$own" ] && die "$own exists: it was started before"
for f in "$ndk/source.properties" "$cm/cmake" "$cm/ninja" "$wt/tools/build-hermes/android.sh" "$wt/vendor/hermes/API/jsi/jsi/jsi.cpp" "$wt/native/jsi" "$here/exc/second.cpp" "$here/load/host.cpp" \
  "$here/pack/lib/aarch64-linux-android/libformatjs_intl_hermes.a" "$here/pack/lib/armv7-linux-androideabi/libformatjs_intl_hermes.a"; do [ -e "$f" ] || die "missing $f"; done
hermesc=${BAKE_HERMESC:-$wt/native/hermes/artifacts/bin/hermesc}; [ -x "$hermesc" ] || die "no hermesc at $hermesc; set BAKE_HERMESC"
want=$(sed -n 's/.*BYTECODE_VERSION = \([0-9]*\);/\1/p' "$wt/vendor/hermes/include/hermes/BCGen/HBC/BytecodeVersion.h")
have=$("$hermesc" -version | sed -n 's/^ *HBC bytecode version: \([0-9]*\)$/\1/p'); [ "$want" = "$have" ] || die "hermesc has bytecode $have, the source needs $want"
command -v node >/dev/null || die 'no node'; python3 -c 'print(1)' >/dev/null || die 'no python3'
bin=$(ls -d "$ndk"/toolchains/llvm/prebuilt/*/bin | head -1)
echo "checkout $(git -C "$wt" rev-parse HEAD)"; sed -n 's/Pkg.Revision/NDK/p' "$ndk/source.properties"; echo "bytecode $have; output $art; free $(free) GB"
if [ -z "$inner" ]; then
  busy=$(pgrep -lx 'cargo|rustc|ninja|clang|xcodebuild|swift-build|java' || true); echo "other builds: ${busy:-none}"
  for p in "$wt/native/hermes/artifacts"; do [ -L "$p" ] && echo "$p is a link to $(readlink "$p") (not used)" || echo "$p is no link (not used)"; done
  [ "$(free)" -ge 36 ] || die "only $(free) GB free, 36 needed"
  [ -n "$check" ] && { echo 'checks passed, nothing built'; exit 0; }
  [ -z "$busy" ] || die 'another build is running'
  mkdir -p "$own"
  I505_INNER=1 exec bash "$here/guard.sh" 30 "$own" bash "$here/run.sh" "$wt"
fi

mkdir -p "$art" "$own/tmp"; export TMPDIR=$own/tmp PYTHONDONTWRITEBYTECODE=1; t0=$SECONDS
node - "$wt" "$art" "$own/android.sh" <<'JS'
const fs = require('fs'), [wt, art, to] = process.argv.slice(2);
let s = fs.readFileSync(wt + '/tools/build-hermes/android.sh', 'utf8');
for (const [a, b] of [['root=$(hostpath "$(cd "$(dirname "$0")/../.." && pwd -P)")', `root="${wt}"`],
  ['out="$root/native/hermes/artifacts/android/$abi"', `out="${art}/android/$abi"`], ['inc="$root/native/hermes/artifacts/android/include"', `inc="${art}/android/include"`]]) {
  if (s.split(a).length !== 2) throw Error('android.sh changed: ' + a);
  s = s.replace(a, () => b);
}
fs.writeFileSync(to, s);
JS
export ANDROID_HOME=$sdk ANDROID_SDK_ROOT=$sdk ANDROID_NDK_ROOT=$ndk BAKE_HERMESC=$hermesc HERMES_ANDROID_ABIS=arm64-v8a,armeabi-v7a HERMES_ANDROID_BUILD_DIR=$own/build CMAKE_BUILD_PARALLEL_LEVEL=${JOBS:-6}
bash "$own/android.sh" --static > "$own/hermes.log" 2>&1 || { tail -20 "$own/hermes.log"; die 'Hermes failed'; }
echo "Hermes $(git -C "$own/build/source" rev-parse HEAD), both ABIs: $((SECONDS - t0)) s; work folder $(du -sm "$own" | cut -f1) MB"
rm -rf "${own:?}/build"   # the later steps read only $art and the checkout

for abi in arm64-v8a armeabi-v7a; do
  case $abi in arm64-v8a) target=aarch64-linux-android28 triple=aarch64-linux-android ;; *) target=armv7a-linux-androideabi24 triple=armv7-linux-androideabi ;; esac
  archive=$art/android/$abi/static/libbakehermes.a; inc=$art/android/include
  flags="--target=$target -fexceptions -frtti -fPIC -fvisibility=hidden -fvisibility-inlines-hidden -ffunction-sections -fdata-sections"
  link="--target=$target -shared -static-libstdc++ -Wl,--gc-sections -Wl,--no-undefined -Wl,-z,relro -Wl,-z,now -Wl,-z,max-page-size=16384"
  names() { "$bin/llvm-nm" --undefined-only --format=just-symbols "$@" | grep 8facebook3jsi | sort -u; }
  exports() { { echo '{ global: host_run;'; sed 's/$/;/' "$1"; echo 'local: *; };'; } > "$2"; }

  # Step 1: an error thrown in one library and caught in the other, and the control with its own JSI.
  o=$own/out/exc/$abi; mkdir -p "$o"; x=$here/exc
  for s in second host; do "$bin/clang++" $flags -std=c++17 -Os "-I$inc" -c "$x/$s.cpp" -o "$o/$s.o"; done
  names "$o/second.o" > "$o/exports.txt"; exports "$o/exports.txt" "$o/exports.map"
  "$bin/clang++" $link -Wl,-soname,libhost.so "-Wl,--version-script,$o/exports.map" "$o/host.o" -Wl,--start-group "$archive" -Wl,--end-group -llog -landroid -lm -ldl -o "$o/libhost.so"
  "$bin/llvm-nm" -D --defined-only --format=just-symbols "$o/libhost.so" | grep -v '^host_run$' | sort -u | diff - "$o/exports.txt" || die 'exports differ'
  "$bin/clang++" $link -Wl,-soname,libsecond.so "$o/second.o" "$o/libhost.so" -o "$o/libsecond.so"
  "$bin/clang++" $flags -std=c++17 -Os "-I$inc" "-I$wt/vendor/hermes/API/jsi" -c "$wt/vendor/hermes/API/jsi/jsi/jsi.cpp" -o "$o/jsi.o"
  "$bin/clang++" $link -Wl,-soname,libcontrol.so -Wl,--exclude-libs,ALL -Wl,-Bsymbolic "$o/second.o" "$o/jsi.o" -o "$o/libcontrol.so"
  "$bin/clang++" --target=$target -static-libstdc++ "$x/main.cpp" -ldl -o "$o/exc-main"
  "$hermesc" -O -emit-binary -out "$o/cases.hbc" "$x/cases.js"

  # Steps 2 and 3: loading time programs and library sizes.
  o=$own/out/load/$abi; mkdir -p "$o"; l=$here/load; pk=$here/pack; rust=$pk/lib/$triple/libformatjs_intl_hermes.a
  cc() { "$bin/clang++" $flags -std=c++20 -Oz "-I$inc" "-I$pk/include" "-I$wt/native/jsi" -c "$1" -o "$2"; }
  stems='supported_values locale pluralrules listformat displaynames segmenter relativetimeformat durationformat'
  for s in $stems; do cc "$pk/src/$s.cpp" "$o/sdk-$s.o"; done
  for f in "$l"/src/*.cpp; do cc "$f" "$o/$(basename "$f" .cpp).o"; done
  names "$o"/*.o > "$o/exports.txt"; cc "$l/host.cpp" "$o/host.o"; exports "$o/exports.txt" "$o/exports.map"; echo '{ global: host_run; local: *; };' > "$o/none.map"
  link="$link -s -Wl,--exclude-libs,ALL"
  for v in exports:libhost none:libhost-noexports; do "$bin/clang++" $link -Wl,-soname,libhost.so "-Wl,--version-script,$o/${v%%:*}.map" "$o/host.o" -Wl,--start-group "$archive" -Wl,--end-group -llog -landroid -lm -ldl -o "$o/${v#*:}.so"; done
  for f in "$l"/src/*.cpp; do
    n=$(basename "$f" .cpp); objects=; for s in $stems; do objects="$objects $o/sdk-$s.o"; done
    case $n in only-supportedValuesOf) objects=$o/sdk-supported_values.o ;; only-*) objects=$o/sdk-$(echo "${n#only-}" | tr 'A-Z' 'a-z').o ;; esac
    "$bin/clang++" $link "-Wl,-soname,lib$n.so" "$o/$n.o" $objects "$rust" "$o/libhost.so" -ldl -lm -o "$o/lib$n.so"
  done
  "$bin/clang++" --target=$target -static-libstdc++ "$l/main.cpp" -ldl -o "$o/load-main"
  echo "== $abi: $(wc -l < "$o/exports.txt") JSI names exported"; node "$l/sizes.ts" "$o"
done
(cd "$art" && shasum -a 256 android/*/static/libbakehermes.a)
find "$own/out" -name '*.o' -delete
(cd "$own/out" && find . -name '*.so' -exec shasum -a 256 {} +)
(cd "$own/out" && tar czf "$here/results.tgz" --exclude '*.o' .)
echo "done in $((SECONDS - t0)) s; work folder $(du -sm "$own" | cut -f1) MB; results: $here/results.tgz"
