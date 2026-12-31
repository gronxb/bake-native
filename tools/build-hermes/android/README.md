# Android Hermes

Run from the repository root on macOS with Android NDK 28.2.13676358,
SDK CMake 3.22.1, Ninja, Python, and the Mac `hermesc` from `pnpm hermes`.

```sh
pnpm hermes                 # macOS: Apple Hermes, then Android when the NDK 28.2 + SDK CMake 3.22.1 are installed
pnpm hermes -- --android    # Android only (needs native/hermes/artifacts/bin/hermesc already)
# or directly:
export ANDROID_NDK_ROOT="$HOME/Library/Android/sdk/ndk/28.2.13676358"
export ANDROID_NDK_HOME="$ANDROID_NDK_ROOT"
tools/build-hermes/android.sh
```

On Windows, the same script runs in Git for Windows' bash with the SDK in
`%LOCALAPPDATA%\Android\Sdk`, the NDK's `windows-x86_64` tools, and the MSVC
`hermesc.exe` from `pnpm hermes` (`native/hermes/artifacts/windows/x64`, or
`BAKE_HERMESC`) as the host compiler; it needs a Python 3 on `PATH`:

```powershell
pnpm hermes -- --android
# then the Android brownfield app, with x86_64 for an x86_64 emulator:
pnpm android:brownfield -- --abis arm64-v8a,x86_64
```

The script reads the source revision from the Apple build plugin and uses its
existing `native/hermes/artifacts/bin/hermesc` for build-time bytecode. Set
`BAKE_HERMESC` if that compiler lives in another checkout. By default it builds
from the Apple plugin's Hermes checkout (`vendor/hermes`, fetched at the pinned
commit if missing) into `vendor/build/android-<abi>`. With
`HERMES_ANDROID_BUILD_DIR` it keeps its own source checkout there (shared by
every checkout that sets the same directory) and one CMake tree per checkout
under `trees/` (CMake caches source paths).

The build produces stripped `libhermesvm.so` and `libbakehermes.so` in
`native/hermes/artifacts/android/<abi>` for `arm64-v8a`, `armeabi-v7a` and `x86_64` with
min API 24, plus the NDK's stripped `libc++_shared.so` and the JSI headers
(`android/include/jsi`). Package the three libraries together and use
`bakenative_hermes.h` from the host. Both libraries link the shared C++ runtime
(`ANDROID_STL=c++_shared`), as does an app's native-view library (kolibri's
Prefab package requires it), so JSI objects and exceptions cross every library
boundary on one runtime and no library carries a copy of its own.

The NDK build runs without a JVM, using Hermes's built-in Unicode backend
(`HERMES_UNICODE_LITE`) with `Intl` disabled. The Apple plugin assembles the
entire artifacts directory when it runs, so build Android after Apple when
producing both in the same checkout.

## Smoke test and timing

```sh
serial=emulator-5580   # an emulator or device you booted
sdk=${ANDROID_SDK_ROOT:-${ANDROID_HOME:-"$HOME/Library/Android/sdk"}}
hermesc=${BAKE_HERMESC:-"$PWD/native/hermes/artifacts/bin/hermesc"}
abi=arm64-v8a
tree="$PWD/vendor/build/android-$abi"   # with HERMES_ANDROID_BUILD_DIR: $HERMES_ANDROID_BUILD_DIR/trees/<key>/$abi
build=$(mktemp -d)
out="$PWD/native/hermes/artifacts/android/$abi"
remote=/data/local/tmp/bakehermes

"$sdk/cmake/3.22.1/bin/cmake" --build "$tree" --target bakehermes_smoke bakehermes_bench
"$hermesc" -O -emit-binary -out "$build/smoke.hbc" tools/build-hermes/android/smoke.js
node packages/core/bake.ts build --target android --root examples/app \
  --hermesc "$hermesc" --out "$build/app"

adb="$sdk/platform-tools/adb"
"$adb" -s "$serial" shell mkdir -p "$remote"
"$adb" -s "$serial" push "$out/libhermesvm.so" "$out/libbakehermes.so" \
  "$tree/bakehermes_smoke" "$tree/bakehermes_bench" \
  "$build/smoke.hbc" "$build/app/android/app.hbc" "$remote/"
"$adb" -s "$serial" shell 'set -e
  cd /data/local/tmp/bakehermes
  chmod +x bakehermes_smoke bakehermes_bench
  export LD_LIBRARY_PATH="$PWD"
  ./bakehermes_smoke smoke.hbc
  for i in 1 2 3; do ./bakehermes_bench app.hbc > /dev/null; done
  for i in 1 2 3 4 5 6 7 8 9 10; do ./bakehermes_bench app.hbc; done'
```

Each sample uses a fresh process with a warm filesystem cache. The first
column times both `dlopen` calls with `RTLD_NOW`. The second times
`bake_engine_load_bytecode` on a newly created engine, including file reading,
evaluation, and microtasks. The benchmark checks that the example emitted an
initial render batch and excludes that check and engine creation from the
second timing. Both columns are in milliseconds.
