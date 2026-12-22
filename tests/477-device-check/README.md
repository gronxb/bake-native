# Device checks for PR #477 (issue #444)

Build: the branch `test/477-device-check-3` (never merge). Its product code is `6b262bc61`: `f368c0fab` (the pull request
after the rebase) and the fix for focus that a script moves, which is JavaScript only. On top it has only this folder, two probe screens per renderer with their catalog rows, and one bench test.
Base: the branch `test/477-device-check-3-base` (never merge). Its product code is `a008b8323` (main), with the same added files.
Report every failure at once, with its image. Do not fix, commit or push anything.

**Order: section 1 (compile and tests) first. Go on only if it is green. Then the benches (5), then the images and probes (2 to 4).**

**The rule under test.** Focus moved by the app or by an opening or closing dialog shows a ring if the last input was a key,
or if there was no touch yet. After a touch it shows no ring. Android's system Back is not a key. Escape is a key.

## 0. Setup

Make two worktrees, never the shared checkout: `HEAD_WT` at `origin/test/477-device-check-3` and `BASE_WT` at
`origin/test/477-device-check-3-base`. On a Mac put them in `/private/tmp`, on Windows in `C:\scratch\worktrees`.
In each: `pnpm install --frozen-lockfile`, then `pnpm build`. A `packages/cli/dist` from before `a008b8323` makes tests fail.

Set `BAKE_HERMES_ARTIFACTS` to a Hermes build for the platform (Android needs `android/arm64-v8a` in it).
All commands run at the worktree root, in a POSIX shell. iOS builds need a Mac.

Lease a device (use your own session name, one per platform):

    agent-device connect --remote-config ~/.simlock/agent-device-farm.json --session p477-ios
    agent-device open --platform ios --os 26.5 --session p477-ios
    # at the end: agent-device close --session p477-ios ; agent-device disconnect --session p477-ios

Android: the same with `--platform android --os 34` and `p477-android`. Run the raw `simctl` / `adb` commands on the machine
that hosts the lease. `UDID` / `SERIAL` below are the ids the lease prints. If the lease gives a simulator set, use
`xcrun simctl --set <ios_simulator_device_set>`. If it gives an ADB socket, set `E2E_ADB_SERVER_SOCKET` for the test runs.
parity5 replaces the Brownfield app on iOS: use a second session for it, or run section 2 last.

### What every report names

- The commit: `git rev-parse HEAD`, and `HEAD_WT` or `BASE_WT`.
- **Full build or `--only` build.** An `--only` result does not count for the catalog. Only the arm without the fix in section 4 may use it.
- The hash of the app that is on the device, taken after the install:

      # iOS: one hash over every file of the installed app
      cd "$(xcrun simctl get_app_container $UDID $APP app)" && find . -type f | LC_ALL=C sort | xargs -I{} shasum -a 256 "{}" | shasum -a 256
      # Android
      adb -s $SERIAL shell 'sha256sum $(pm path com.bakenative.examples.brownfield | head -1 | cut -d: -f2)'

`APP=com.bakenative.examples.brownfield` in all commands.

## 1. Compile and tests, before any bench

The Rust, Swift and Kotlin code of `6b262bc61` is that of `f368c0fab`, which was never compiled. All commands run in `HEAD_WT`.

### Mac mini: Rust and Swift

    # the compile-time check, about the first minute: it must compile
    cargo check --manifest-path native/rust/Cargo.toml -p bake-core
    # the same check must refuse a flag above bit 23. Expected: error[E0080], evaluation panicked. Then undo it.
    sed -i '' 's/^pub const HANDLER_BUTTON: u32 = 1 << 20;/pub const HANDLER_BUTTON: u32 = 1 << 24;/' native/rust/crates/bake-core/src/style_keys.rs
    cargo check --manifest-path native/rust/Cargo.toml -p bake-core
    git checkout -- native/rust/crates/bake-core/src/style_keys.rs

    # the whole Rust and Swift checks, as CI runs them
    pnpm check --only signal-engine --no-cache
    pnpm check --only rust --no-cache
    BAKE_RUST_SLICES="macos ios-sim" pnpm check --only rust-apple --no-cache
    BAKE_RUST_SLICES="macos ios-sim" pnpm check --only apple-host,apple-text --no-cache
    # UDID: the leased or booted simulator
    node tools/apple-host-tests.ts "$UDID" /private/tmp/p477-kit.xcresult

`Probe477CommitBench` runs with the last command too. It must compile and pass.

### This PC's build slot: Kotlin, and Rust on Windows

CI has a Linux job for Kotlin, but it starts only when the pull request branch is pushed. CI never compiles the Rust code on Windows.

    pnpm check --only android-host,android-api,kotlin-api --no-cache
    cargo test --manifest-path native/rust/Cargo.toml -p bake-core -p bake-jsi -p bake-host-gpui -p bake-wasm

The first line contains `BatchAllocationTest` (row C4). The Android Rust library is compiled by the app build in section 3a, on the Air.

## 2. parity5 images: `shadcn-dialog`, `shadcn-menu`, `app-overlay`

These three are Octane screens. parity5 has no React version of them; React is covered by sections 3 and 4.

| Target | Cells per screen | Total |
|---|---|---|
| iOS | 4 (`light`/`dark` x `text`/`bigtext`) | 12 |
| Android | 8 (`light`/`dark` x `phone`/`tablet`/`desktop`/`phone-native`) | 24 |
| macOS | 6 (`phone`/`tablet`/`desktop` x `light`/`dark`): the 6 failing cells of issue #444 | 18 |

    export PARITY5_ONLY=shadcn-dialog,shadcn-menu,app-overlay
    E2E_IOS_DEVICE=$UDID     pnpm --filter @bake-native/e2e-tests parity5:ios       # + E2E_IOS_DEVICE_SET for a leased set
    E2E_ANDROID_SERIAL=$SERIAL pnpm --filter @bake-native/e2e-tests parity5:android # never emulator-5554/5556/5558
    PARITY5_TARGETS=mac      pnpm --filter @bake-native/e2e-tests parity5

Expected: every cell passes. Summary: `tests/e2e/.e2e/parity5/summary.md`. Each cell folder has `report.json`, the native PNG,
the Chromium PNG and `diff-hydrated.png`.
Open the native and Chromium images of every cell; a pass alone is not enough. `shadcn-dialog` must show the ring on the
x (close) button, as Chromium does. In the other two, the ring must be on the same control as in Chromium, or absent in both.
If a cell fails, run that cell in `BASE_WT` too and report both images.

## 3. Touch, Escape and Back, in React and Octane

### 3a. Existing tests

    node tests/e2e/prepare.ts ios        # all bundles; --only is not supported on iOS
    E2E_IOS_CLOUD_SESSIONS=p477-ios pnpm e2e:ios scenarios/a11y-overlays scenarios/modal-dialog scenarios/dialog-clicks \
      scenarios/heading-button scenarios/shadcn --reporter list --retries 0 --output .e2e/p477/ios
    node tests/e2e/prepare.ts android
    E2E_ANDROID_CLOUD_SESSIONS=p477-android pnpm e2e:android scenarios/a11y-overlays scenarios/modal-dialog scenarios/dialog-clicks \
      scenarios/heading-button scenarios/shadcn platform/a11y-overlays platform/modal-dialog --reporter list --retries 0 --output .e2e/p477/android

Run the iOS dialog and keyboard tests with nothing else running on the Mac. Expected: all pass. `platform/a11y-overlays/close-request` is the Back test for both renderers. If a test fails, run it in `BASE_WT`.

### 3b. Probe screen

These tests do not check the ring itself. The probe does: a control turns **green** when it shows its focus ring, else it is **grey**.
It is the catalog row `probe-477` in both renderers (`tests/a11y-overlays/react/probe-react` and `tests/a11y-overlays/probe-octane`).
At launch a `<Modal>` with "Info" (no `onPress`) and "Dismiss" is open. The page behind it has "Open modal", a text field and
the line `close requests: N`, which counts the close requests the second modal received.
Measured in Chromium 159, both renderers, both commits: every row below gives the "Expected on head" result.
The full builds of 3a already contain it. Install them:

    xcrun simctl install $UDID tests/e2e/.out/ios-build/Build/Products/Debug-iphonesimulator/iOSBrownfield.app
    adb -s $SERIAL install -r examples/android-brownfield/app/build/outputs/apk/release/*.apk

Launch. `R` is `react` or `octane`. **Launch again before every row**: a ring from the row before changes the next result.

    xcrun simctl terminate $UDID $APP; xcrun simctl launch $UDID $APP -BakeE2EOpen $R/probe-477
    adb -s $SERIAL shell pm clear $APP; adb -s $SERIAL shell am start -W -S -n $APP/.CatalogActivity --es open $R/probe-477

Keys. iOS: bring the Simulator window to the front, turn on I/O > Keyboard > Connect Hardware Keyboard and press Escape.
**Turn it off again directly after T5**, because iOS may show no software keyboard while it is on. This is setup advice only: the cause of the
keyboard tests that were red once is not known (#539). Before each run of 3a read it: `defaults read com.apple.iphonesimulator ConnectHardwareKeyboard` must not be 1
(a value under `DevicePreferences` for this UDID wins over it).
Android: Escape is `adb -s $SERIAL shell input keyevent 111`, Back is `adb -s $SERIAL shell input keyevent 4`.
On iOS run `xcrun simctl uninstall $UDID $APP` and install again after each new build, so that no saved frame from the build before is shown
(the Swift app does not read the `-BakeE2EClearFrames` option that some tests pass).
Take a screenshot after each row: `xcrun simctl io $UDID screenshot x.png`, `adb -s $SERIAL exec-out screencap -p > x.png`.

| Row | Steps after launch | Expected on head | Expected on base |
|---|---|---|---|
| T1 | none | **"Info" green**, "Dismiss" grey | nothing green |
| T2 | tap Dismiss | the first modal goes; nothing green | the same |
| T3 | tap Dismiss, tap Open modal | the modal opens; "Close" grey | the same |
| T4 | T3, then tap Close | the modal closes; "Open modal" grey | the same |
| T5 | T3, then Escape | the modal closes, `close requests: 1`, **"Open modal" green** | closes; "Open modal" grey |
| T6 (Android only) | T3, then Back | the modal closes, `close requests: 1`, "Open modal" grey | the same |
| T7 | tap Dismiss, tap the field, type `a`, press Return on the software keyboard | the modal opens; **"Close" green** | opens; "Close" grey |

Run T1 to T7 for React and Octane, on head and on base. Both renderers must give the same result.
T1 and T7 decide: they are green on head and grey on base. T7 needs no hardware key. T2, T3, T4 and T6 only show that no ring appears
where none belongs; they count only if T1 is green on the same build.
T5 counts only if Escape reached the app, that is if `close requests` went to 1. If the modal stays open and the line still says 0, report
"Escape did not arrive", not a failure of the ring, and say how the key was sent. On Android, Escape closes the modal only if Android turns
the unhandled Escape into Back.
A hardware key inside an iOS sheet as tall as its content is a known difference. This probe does not use one.

### 3c. Focus moved by JavaScript: a plain View with `aria-modal`

The catalog row `probe-477-view` in both renderers. It has no `<Modal>`, only a `<View role="dialog" aria-modal="true">` with "Info" and
"Other". Our JavaScript focuses the first control of such a View after the mount. **A browser does not: this is a known difference.**
No commit follows that focus by itself, so this row shows whether the core asks for one.

Launch `$R/probe-477-view` as in 3b, **touch nothing**, wait 2 seconds and take a screenshot.

| Row | Platform | Expected on head | Expected on base |
|---|---|---|---|
| V1 | iOS, Android | **"Info" green**, "Other" grey, without any touch | both grey, until something else on the page commits |
| V1 | macOS, Windows | **"Info" green**, "Other" grey, without any touch | the same: this row does not tell head from base here |
| V1 | web | both grey | both grey |
| V2 | iOS, Android, with JavaScript held off (section 4) | both grey: the core itself does not focus a plain View's child | both grey |

V1 for React and Octane. On V1 base, do not change the appearance or touch the screen before the screenshot: that makes a commit and "Info" turns green.
On macOS and Windows the desktop host commits the document before it draws each frame (`build_scene_split` calls `commit_current`), so the
first frame after the mount shows the ring on base too.

## 4. First frame, before the app's JavaScript runs

Hold JavaScript off by adding this to the launch command (keep the rest of it):

    iOS:      -BakeHydration manual          then, to start JavaScript: xcrun simctl spawn $UDID notifyutil -p com.bakenative.hydrate
    Android:  --es BakeHydration manual      there is no start signal: launch again without it

**The arm without the fix** needs no Rust build. In `HEAD_WT`:

    git apply tests/477-device-check/unfixed.patch
    node tests/e2e/prepare.ts ios                                                            # iOS always builds everything
    node tests/e2e/prepare.ts android --only react/probe-477,octane/probe-477                # or a full build
    # install, run row F1, then undo it and build again:
    git apply -R tests/477-device-check/unfixed.patch

| Row | Screen (`-BakeE2EOpen` / `--es open`) | With the fix | Without the fix |
|---|---|---|---|
| F1 | the probe, `react/probe-477` and `octane/probe-477` | "Info" is green | "Info" is grey and **"Dismiss" is green**: focus skips the button that has no `onPress` |
| F2 List | `react/coin-list` and `octane/showcase` | rows are painted; a drag scrolls the rows made for the first frame; no crash, no empty area where rows were baked | the same |
| F3 scroll box | `react/scroll` and `octane/scroll` | the inner list and the horizontal strip scroll by touch; the header stays "list scrollTop 0" because `onScroll` is JavaScript | the same |

After F2 and F3, start JavaScript. Expected: nothing jumps or flashes, the List scrolls past the baked rows, and in F3 the header
number follows the scroll.

**F2 and F3 cannot fail because of this bug.** The `.baked` files of `coin-list` and both `scroll` screens are byte
for byte the same with and without the fix. `showcase` differs only in the button flag of six buttons that also have `onPress`. These rows only
show that the fix breaks nothing, so run them with the fix only, on a full build. If one fails, run it in `BASE_WT`.
F1 is the check that separates the two arms.

Check without a device, on a built bundle (`<dir>/frame.baked`):

    node packages/cli/dist/bake.js inspect baked <dir>/frame.baked

With the fix the Info row reads `[button]` (React) or `[pointer, button]` (Octane). Without it, `button` is missing.

## 5. Benches: at most 3% slower than the merge base

No physical device is used. One Mac runs everything, with nothing else running on it. Release builds.
`paired.mjs` (in this folder) runs base, head and base again in alternating order, each in a new process. It prints the median of the
paired differences for head against base, and for base against itself.

**Base against base runs first** (the commands with `$BASE_WT` in both places). `paired.mjs` prints the 95% range of its median. If that
range is wider than 3 points, the row cannot answer: report it and do not run its head series. Then run base against head.

**The numbers below are fixed. Do not change them, and do not add runs after you have seen a result.** One series per row counts.
The base against base series has the same number of pairs as the row.

| Row | What it measures | Touches the changed code | Pairs |
|---|---|---|---|
| C1 `P477 handlers` | UIKit commit that sets the handlers of 40 views | yes: the core removes the button bit from the mask here | 40 |
| C2 `P477 width` | UIKit commit that changes the width of the same 40 views, no handler | only that one mask operation per changed view | 40 |
| C3 `doc::perf` | core commits without a host: four existing rows, none sets a handler | as C2 | 40 |
| C4 `BatchAllocationTest` | Android, bytes allocated per commit | no: it guards the 0 B budget | 1 run |
| S1 `bakedCommitMs` | read, decode and first commit of a `.baked` file, in `bake_headless` | yes: each row is read with the new handler bits | 1000 |
| S2 `firstCommitMs` | first commit of a `.baked` screen in UIKit on the simulator (after the decode) | yes | 40 |
| S3 first-frame recording | tap to first content, from the screen recording | the whole path | 10 launches per cell |

**Rows that show a List:** S1 (both apps: `examples/showcase` and `examples/react-coin-list`), S2 (`testBenchmarkCoinList500Rows`) and
S3 (`showcase` and `norrow`). C1, C2, C3 and C4 have none. The shared List slot pool of #473 is in both arms, so it cancels out. S2 drives the
native List with its own script and does not use that pool.

**Result of C1, C2, C3, S1 and S2.** `PASS`: head/base is at most +3%. `FAIL`: more. `CANNOT ANSWER`: the 95% range of
base against itself is wider than 3 points; report it as it is, and the requester decides.

Build in each worktree (`$BASE_WT` and `$HEAD_WT` are absolute paths, `UDID` is one simulator for both):

    BAKE_RUST_SLICES=ios-sim tools/build-rust-apple.sh
    xcodebuild build-for-testing -quiet -scheme BakeNativeKitTests -configuration Release ENABLE_TESTABILITY=YES \
      -destination "platform=iOS Simulator,id=$UDID" -derivedDataPath .p477-dd
    cargo build --release --manifest-path native/rust/Cargo.toml --bin bake_headless
    cargo test --release --no-run --manifest-path native/rust/Cargo.toml -p bake-core --lib
    pnpm build && for a in examples/showcase examples/react-coin-list; do node packages/cli/dist/bake.js build --root $a --target ios; done

C1, C2 and S2. Run each `$P` line first with `--head` set to its own `--base` command and `--out base-<name>.json`, then as written:

    X() { echo "cd $1 && xcodebuild test-without-building -scheme BakeNativeKitTests -configuration Release -destination 'platform=iOS Simulator,id=$UDID' -derivedDataPath .p477-dd -only-testing:BakeNativeKitTests/$2"; }
    P="node $HEAD_WT/tests/477-device-check/paired.mjs"
    $P --pairs 40 --base "$(X $BASE_WT Probe477CommitBench)" --head "$(X $HEAD_WT Probe477CommitBench)" --values "P477 handlers,P477 width" --out c1c2.json
    T=BakeUIKitTests/testBenchmarkCoinList500Rows
    $P --pairs 40 --base "$(X $BASE_WT $T)" --head "$(X $HEAD_WT $T)" --values firstCommitMs --out s2.json

C3 (base against base first, as above) and C4:

    C() { echo "cd $1 && cargo test --release --manifest-path native/rust/Cargo.toml -p bake-core --lib doc::perf -- --nocapture --test-threads=1"; }
    $P --pairs 40 --base "$(C $BASE_WT)" --head "$(C $HEAD_WT)" --out c3.json \
      --values "invalidate .active ~ .item across 128 children,invalidate .active ~ .item across 512 children,invalidate .item:has(~ .active) across 128 children,one width change in 512 children"
    (cd native/android && ./gradlew :bakenative:testDebugUnitTest --rerun --tests '*BatchAllocationTest*')      # in HEAD_WT; expected: passes, 0.0 B per commit

**C3, second try for the three `invalidate` rows.** In the first try one call was one sample, and the rows could not answer. Now one sample
is one call in each of many equal documents (256 with 128 children, 64 with 512 children), timed as one interval, and a run prints the
median of 31 samples. `one width change` has its answer already and is not measured again. Base against base first, then once as written.
Each line also prints the length of a sample. If it is under 100 µs, report that and do not use the row. This is the last try: if a row
still cannot answer, the PR says so.

    $P --pairs 40 --base "$(C $BASE_WT)" --head "$(C $HEAD_WT)" --out c3-again.json \
      --values "invalidate .active ~ .item across 128 children,invalidate .active ~ .item across 512 children,invalidate .item:has(~ .active) across 128 children"

S1 (base against base first, as above), once for each app (Octane `examples/showcase`, React `examples/react-coin-list`):

    H() { echo "$1/native/rust/target/release/bake_headless --bundle $1/$2/dist/ios/app.hbc --baked $1/$2/dist/ios/frame.baked"; }
    for a in examples/showcase examples/react-coin-list; do
      $P --pairs 1000 --base "$(H $BASE_WT $a)" --head "$(H $HEAD_WT $a)" --values bakedCommitMs --out s1-$(basename $a).json
    done

If `CARGO_TARGET_DIR` is set, unset it: each worktree needs its own binaries.

S3 replaces the Brownfield app on the simulator, so run it last. In each worktree:

    E2E_IOS_DEVICE=$UDID node tests/e2e/first-frame/build.ts
    E2E_IOS_DEVICE=$UDID FIRST_FRAME_REPEAT=10 FIRST_FRAME_EXAMPLES=showcase,norrow,shadcn \
      pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.first-frame.config.ts --target ios --grep cold

Expected: no blank frame, and every launch under 500 ms. **S3 cannot judge 3%**: a recording has one frame per 16.7 ms and the times are about
67 to 83 ms, so one frame is already 20% or more. Report the medians of both arms, without a verdict on speed.

What the numbers do not cover:

- There is no harness for the first frame on the Android emulator, and none for the small extra work on each touch down and key press.
- C1 and C2 are new in this branch and were written without a Mac. If `Probe477CommitBench.swift` does not compile, report it; do not repair it.
- `doc::perf` has no row that sets handlers. C1 covers that, with the core inside it.

**Do not use** `tests/e2e/android-coldstart/run.ts` or the `coldstart` mode of `tests/e2e/android-device-perf/run.ts`. They need `DemoActivity` and
`examples/android/android.ts`, which are no longer in the repository.

## 6. Report

For each section: device, OS version, the three facts of section 0, pass or fail per row, and the path of each image.
For the benches: the lines that `paired.mjs` prints and its `--out` files. Then remove your worktrees and release the devices.
