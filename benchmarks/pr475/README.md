# Mobile comparison for #475

Test branch only. Never merge. Use one arm64 iOS simulator and one arm64 Android emulator.
Compare `31b367050` with `d195504c2` on the same lease, OS, viewport and toolchain per platform.
Run on the machine hosting the lease. Keep it idle, on power, with no debugger.

## Prepare four release artifacts per platform

Set `KIT` to the absolute path of this directory outside the comparison checkouts. Export
`BUILDS` (a new artifact directory), `BAKE_HERMESC` (matching compiler) and `MODE` (`start` or
`probe`). For each revision and mode use a fresh checkout of that revision, its built JS
workspace including the CLI, matching Hermes artifacts and a fresh native build directory.
Run the relevant block from the checkout root. Never build the test branch as an arm.

For iOS set `DD` to a unique absolute DerivedData path per build.

```sh
set -eu
DEST="$BUILDS/$(git rev-parse HEAD)"
mkdir -p "$DEST"
node "$KIT/stage.ts" ios "$MODE"
BAKE_RUST_SLICES=ios-sim sh tools/build-rust-apple.sh
(cd benchmarks/ios-device && xcodegen generate)
xcodebuild -quiet -project benchmarks/ios-device/BakeBenchIOS.xcodeproj \
  -scheme BakeBenchIOS -configuration Release -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$DD" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES build
ditto "$DD/Build/Products/Release-iphonesimulator/BakeBenchIOS.app" "$DEST/$MODE.app"
cp native/rust/artifacts/BakeNativeRust.xcframework/ios-arm64-simulator/libbake_abi.a "$DEST/$MODE.a"
```

For Android set `ANDROID_NDK_ROOT` and use the release toolchain with fat LTO.

```sh
set -eu
DEST="$BUILDS/$(git rev-parse HEAD)"
mkdir -p "$DEST"
node "$KIT/stage.ts" android "$MODE"
BAKE_HERMES_ARTIFACTS="$PWD/native/hermes/artifacts" BAKE_ANDROID_ABIS=arm64-v8a \
  sh native/android/bakenative/build-rust.sh
(cd native/android && ./gradlew :bakenative-demo:assembleRelease)
cp native/android/bakenative-demo/build/outputs/apk/release/bakenative-demo-release.apk "$DEST/$MODE.apk"
```

## Run once per platform

Use the Simlock session flow in AGENTS.md and release it afterwards. Export `OUT` as a new
directory path with an existing parent. Export the local lease identifier as `SIM` for
`node "$KIT/ios.ts"` or `E2E_ANDROID_SERIAL` for `node "$KIT/android.ts"`.
The runner prints library and HBC SHA-256 hashes before launching. Keep `records.jsonl`,
`summary.json` and the individual logs, including failures. A nonzero exit requires review.

- **Native** measures `TICKS100_MS` for 100 synchronous commits with four fixed-box price
  writes each, using the 500-row CoinList snapshot with 18 slots. This bypasses JS mounting.
- **Batch** mounts React and Octane through `mountNative`. Only the probe build hides the
  direct signal shortcut from each renderer so one 160 × 32 text update reaches each
  `prepareBatch().apply()`. The inclusive interval ends on return from `signalSession.applyBatch`.
  The nested `bn.commit()` time is also reported separately. After 64 warmups, preallocated
  buffers collect 16 groups of 64 intervals and log once. Each sample reports mean ms per
  batch and the smallest positive clock step in 10,000 reads. Groups below 100 clock steps,
  unexpected commands, counts or layout invalidate the affected measurement.
- **Start** uses uninstrumented React and Octane Norrow bundles and runtime. The Android
  activity selects assets and reads existing host metrics. Both hosts report `firstCommitMs`
  and process age at hydration (interactive), requiring successful snapshot adoption with zero
  new views. The Android process start timestamp has millisecond precision.

Each row uses 40 pairs of fresh processes, alternating order. Finish all base/base rows first.
For each pair compute 100 × (second arm − first arm) / first arm, keeping arm labels fixed
when launch order reverses. Take the median and a seeded 95% percentile bootstrap interval
over pairs (20,000 resamples). Missing samples or a baseline interval wider than three
percentage points mean **cannot answer** and exclude that row from base/head. Metrics from
one launch share a raw log. Only eligible rows enter the comparison. Never retry or discard
a failed launch. With 40 complete comparison pairs, a median change of 3% or less passes.
A median above 3% indicates regression. Each report prints the 95% range and states when
it crosses 3%. Crossing the limit leaves the median verdict unchanged. An incomplete row
reports **cannot answer** and marks the range unavailable.
