# Android brownfield example ("Brownfield")

The Android twin of [`examples/ios-brownfield`](../ios-brownfield/README.md): an existing Android
app (native Activities, a platform action bar) that embeds BakeNative screens. Its application id is
the iOS bundle id, `com.bakenative.examples.brownfield`.

Open **Examples**, choose a category and an example, then choose **React** or **Octane** when
both are available. A single-renderer example opens directly. Each screen carries its own renderer
in the same installed host. **Modules** opens the native module checks.

For Simlock E2E sessions, pass `--no-test-ime` on the first
`agent-device open --platform android --no-test-ime --session <session>`. Keyboard and viewport
tests need the system keyboard to appear and resize the window.

The Kotlin namespace is
`com.bakenative.examples.brownfield`, so an Activity's full name is
`com.bakenative.examples.brownfield.CatalogActivity` (`am start -n com.bakenative.examples.brownfield/com.bakenative.examples.brownfield.CatalogActivity`).

## Build, install, check

```sh
pnpm android:brownfield -- --serial <serial>    # node examples/android-brownfield/make.ts
```

One command from a checkout (run it again after main changes). `make.ts`:

1. builds each renderer's catalog: its rows of [`examples/brownfield-catalog.json`](../brownfield-catalog.json)
   (the list the iOS app's `build-octane.sh` reads too), each from a fresh `dist/android` with
   `bake build --target android --bake` (with its first-screen snapshot `frame.baked`) and the same
   Geist styles as iOS, into `build/<renderer>/<name>/` (`build/react`, `build/octane`),
   plus `examples.json` (the rows) and `build.json` (the commit);
2. runs `bake native link --target android` over those bundles: the modules they use (Clipboard,
   Linking, Share, the Video view) and the screens' spec contracts (`OrderScreenSpec`,
   `ActivityScreenSpec`), in `.bake/native/android` (the `:bakenative-app-modules` project the app
   compiles);
3. builds `libbakenative.so` with `native/android/bakenative/build-rust.sh` next to Android Hermes;
4. builds the release APK, `:app:assembleRelease` (R8, signed with the debug key; `--debug` for
   debug), at `app/build/outputs/apk/release/app-release.apk`, with each renderer's bundles in its assets
   as `react/<name>/` and `octane/<name>/`;
5. installs it, launches it, waits for its catalog (both tabs and the Octane catalog's first row) in the
   accessibility tree and checks the crash buffer. With `--lock <file>` it holds that device lock
   file meanwhile. The app stays installed.

Options: `--no-run`, `--skip-bundles`, `--bundles-only`, `--skip-rust`, `--only <name,...>`,
`--abis <list>` (default `arm64-v8a`), `--extra <row>` (below). Needs what [`examples/android`](../android/README.md)
needs: `pnpm install`, Android Hermes (`pnpm hermes -- --android`), the SDK and NDK 28.2, JDK 17+,
Rust with the Android targets and cargo-ndk.

The host library is built from source (`native/android`), as in `examples/android`. The runtime
AAR (one `libbakenative.so`) does not run native-view commands generated in C++ (the Video view's),
which the catalog uses.

### One catalog for iOS and Android

[`examples/brownfield-catalog.json`](../brownfield-catalog.json) is the catalog of the app on both
platforms: each row's id, renderer (`octane` or `react`: the tab that lists it, checked against its
example's `src/App.tsrx` or `src/App.tsx`), section (`screen`: a whole screen; `embedded`: a section
in a native screen, with the native `toolkit` per platform), order, title, description and example
(its bundle). The shells read it only through [`examples/brownfield-catalog.ts`](../brownfield-catalog.ts):
`build-octane.sh` and `make.ts` build each renderer's bundles and write the generated `examples.json` it
shows. A row that cannot be on one platform says so in the definition (`"skip": { "android":
"<why>" }`); there is none. `tools/check-brownfield.ts` (`pnpm check`, `--quick` too) fails when
an app keeps a list of its own, when the platforms' rows differ beyond those entries, or when a
built `examples.json` or bundle differs from the definition.

| | iOS | Android |
| --- | --- | --- |
| Rows, sections, order, titles, examples | `brownfield-catalog.json` | the same |
| Bundle source | the checkout `build-octane.sh` runs in | the checkout `make.ts` runs in, built fresh |
| Embedded section (Octane) | Order screen in UIKit, Home screen in SwiftUI | Order screen in Android Views, Home screen in Compose |
| Embedded section (React) | Order screen in UIKit | Order screen in Android Views |
| Safe area row (`edgeToEdge`) | edge to edge, header under the status bar | under the action bar: the Android view does not yet lay a page out under the status bar with the bars as its safe area |
| Dark pages | the bar's title turns light (`onCanvasBackground`) | the action bar keeps its colors (no page background callback on Android yet) |

Hermes has no `Intl.Segmenter` on any target: Pretext reads it through `globalThis` (without it a
Thai-like run breaks as one word, as ICU does without its dictionaries). `@ui-sdk/core` is patched
(`patches/@ui-sdk__core@0.1.0-beta.18.patch`) to format numbers, compare text and canonicalize
locales by hand where there is no Intl (a runtime whose host has not installed its ICU provider).

Both apps ship the examples as main has them. An installed build shows its commit in Settings →
Build (`build.json`, `+dirty` when the working tree differed): the two apps show the same screens
only when they were built from the same commit, and an example taken from an unmerged branch (a
stress-views mode, say) shows on one platform only. `make.ts` warns when a catalog example has
uncommitted changes.

## First open

Each screen's first open shows its content in its first frame, from the first-screen snapshot
the APK ships (`app.baked`, `bake build --bake`); the catalog prewarms each row's screen as the
row comes on screen (`BakeNativePrewarm.prewarm`, as the iOS catalog does in `willDisplay`; a row that scrolls away calls the cancel it returned), so the open
only attaches views laid out already. Without the snapshot (the iOS default: it relies on the
device's frame cache) a first open drew 3 to 4 frames of background and showed its content 350
to 1,000 ms after the tap on an SM-A185N; only later opens had a cached frame.

| Screen | First open before | First open now | Second open |
| --- | --- | --- | --- |
| Starter app | +393 ms, 3 blank frames | +72 ms, 0 | +73 ms, 0 |
| Markets showcase | +758 ms, 4 | +106 ms, 0 | +112 ms, 0 |
| Norrow shop | +482 ms, 3 | +104 ms, 0 | +99 ms, 0 |
| Native header | +523 ms, 3 | +118 ms, 0 | +110 ms, 0 |
| Native tab bar | +353 ms, 3 | +92 ms, 0 | +88 ms, 0 |
| shadcn/ui | +633 ms, 4 | +174 ms, 0 | +124 ms, 0 |
| Stress views | +1,013 ms, 4 | +330 ms, 0 | +302 ms, 0 |

Times from the tap to the first frame with the screen's content (release APK, SM-A185N). "Before"
opened each screen right as the app started; "now" with the catalog shown 2 s before, as a tap
does. A screen opened right as the app starts now takes 490 to 880 ms (the process start), with 0
blank frames. `OpenProbe` logs each open (tag `BrownfieldOpen`): the content time,
the window draws before it (blank frames), the launch phases and the prewarm outcome.
`tests/e2e/android-brownfield/first-open.e2e.ts` checks it: 0 blank frames, the snapshot first,
content within 1 s, for a first and a second open of each screen. Test launches:
`am start -n com.bakenative.examples.brownfield/com.bakenative.examples.brownfield.CatalogActivity --es open <name> [--ez clearFrames true]`.

## Embedded in a native app

The section is `examples/brownfield-embed` in Octane and `examples/brownfield-embed/react`
(the Order screen's live delivery card in React) in React, the bundles iOS embeds. React
has the order screen only: a React build always bakes its first screen, and one bundle bakes one
card.

- **Order screen in Android Views** (`OrderActivity`): the order summary (total, drop-off) pinned
  under the action bar, a Standard / Express control, then a `ScrollView` with the Octane live
  delivery card and native item and help rows that open native screens.
- **Home screen in Compose** (`HomeActivity`): the greeting and a Week / Month segmented button
  pinned on top, then a `LazyColumn` with the Octane steps chart (an `AndroidView`) and workout rows.

The BakeNativeView opens with `fitsContent = true`: it does not scroll and is as tall as its page,
so the screen scrolls as one.

Values cross both ways:

- Native -> JS: host events. The speed control and the range buttons call
  `view.send("speed", "\"express\"")` / `view.send("range", "\"month\"")`; the card listens with
  `host.on` and shows "Updated from native".
- JS -> native: the screen's module from the spec (`OrderScreen.native.ts`,
  `ActivityScreen.native.ts`): `OrderScreenModule` and `ActivityScreenModule` extend the generated
  `OrderScreenSpec` / `ActivityScreenSpec` and are registered with
  `view.modules.registerAll(BakeNativeBundleModules.root(orderScreen = ...))` before `load`. They are
  called on the JS thread and post the change to main. The card's tip, drop-off and bar buttons
  call them.

Each change from the card plays the cue on the native value (`ChangeCue.kt`, the Compose greeting
in `HomeActivity`): a haptic, a bounce to 1.06, an accent wash fading over 0.8 s and an "Updated
from Octane" pill for 1.5 s. The action bar's **Outline** draws a dashed outline and an "Octane"
tag over the section. A React row says React in both (the row's renderer, passed to the screen).

The bundle picks its card with the `variant` root prop on iOS. Android roots take no initial props
yet, so without it the card follows the screen's module (`hasNative('ActivityScreen')`).

## Perf monitor

Build with `node examples/android-brownfield/make.ts --debug`. Open **Settings**
and turn on **Perf monitor**. The setting takes effect immediately and persists until
you turn it off or reset settings. Release builds omit the switch and monitor.

Drag the capsule to move it. Tap it for frame intervals, UI FPS and the last
30 samples of process proportional set size (PSS). Orange bars mark estimated missed
refreshes. On a BakeNative screen the panel also shows first commit, layout, Hermes
startup, evaluation and adoption metrics.

The monitor detects the visible BakeNative root automatically. **Open** and **Close**
mark its bundle on all three graphs over the last 30 seconds. The signed value in the
capsule and **since open** compare process memory with the sample before detection.
Back in the catalog, **since monitor start** compares against the first sample.

## Developer settings

The catalog's **Settings** action. Kept in SharedPreferences; each applies from the next screen
opened, Appearance at once.

| Setting | What it does |
| --- | --- |
| Perf monitor | Above |
| Hydration delay | Off, 1s, 3s, 5s: the screen opens with `Hydration.NEVER` and calls `hydrate()` that long after the snapshot shows (from the second open, once the first frame is cached) |
| Use cached first screens | `BakeNativeView.cachesFrames` (on by default, BakeNativeView's default) |
| Clear cached first screens | Deletes `<cacheDir>/bakenative/frames` |
| Section outline | The embedded screens' outline |
| Appearance | System / Light / Dark: `UiModeManager.setApplicationNightMode` |
| Build | The commit the bundles were built from, the device, the display rate |
| Reset all settings | Every setting back to its default |

## E2E host

The app users run is the app the Android E2E suite runs (`pnpm e2e:android`, every catalog screen),
as `examples/ios-brownfield` is on iOS. `node tests/e2e/prepare.ts android` builds it. The host is
`com.bakenative.examples.brownfield`. The measurements below (first open, tap to first frame,
video) are a separate pipeline on the same app (`tests/e2e/pipeline.android-brownfield.config.ts`,
helpers in `tests/e2e/android-brownfield/host.ts`). The Galaxy A18 first-frame gate opens its rows too.

- **Screens**: `am start -n com.bakenative.examples.brownfield/com.bakenative.examples.brownfield.CatalogActivity --es open <name>` opens
  a screen as a tap on its row does (`--es open react/<name>`: a React row; a bare name is the
  Octane catalog's; `--ez clearFrames true`: no cached first screens).
- **Fitted window**: `--es window fitted` next to `--es open react/<name>` opens the screen in
  `FittedWindowActivity`: a window that ends at the system bars and becomes smaller when the keyboard
  opens (`adjustResize`), as many existing apps have it. An embedded entry (`react/offset-card`) is a card
  between native views there. The app's Settings screen opens the keyboard form and the card this way. From
  Android 15 the system lays the window out behind the bars, because the app targets Android 16.
- **Test bundles**: a test builds an example with its own build env (e.g. examples/video with
  `VITE_VIDEO_SOURCE=asset`: its bundled clip, no network), pushes `dist/android` to the app's
  `files/e2e/<dir>` (`/sdcard/Android/data/<application id>/files/`) and opens it
  with `--es bundle e2e/<dir>`. The app opens bundles from that directory only.
- **Test bundles as rows**: bundles pushed under `files/e2e/` show as "Test: <dir>" rows first in the catalog, so a test taps them as a user taps a row.
- **Native views and modules**: every root registers the generated `BakeNativeAppViews` (the Video
  view) and the app-wide modules; the embedded screens add their spec modules.
- **Fixture apps as rows**: `--extra <name>|<dir>|<title>|<description>` builds an app outside the
  catalog as one more row of the Octane catalog, after the catalog's rows, as iOS's
  `BAKE_EXTRA_EXAMPLES` does (repeat it for more rows). Its bundle goes through `bake native link`
  with the catalog's, so its registry modules (`native/<name>/*.kt`) are compiled into
  `:bakenative-app-modules`, and a test opens it with `--es open <name>`. What it writes stays in
  the git-ignored `build/` and `.bake/`. With `--only <name>` the catalog's bundles of a previous
  build are reused. The registry modules screen is part of the catalog, so the E2E suite checks it:

  ```sh
  node tests/e2e/prepare.ts android --abis arm64-v8a,x86_64
  E2E_ANDROID_SERIAL=<serial> pnpm e2e:android scenarios/registry-modules platform/registry-modules
  ```

```sh
E2E_ANDROID_SERIAL=<adb serial> E2E_ANDROID_DEVICE=<agent-device name> \
  pnpm --filter @bake-native/e2e-tests pipeline:android-brownfield
```

| Test | Checks |
| --- | --- |
| `first-open.e2e.ts` | the first and second open of each screen: content in the first frame, from the snapshot, within 1 s |
| `tap-first-frame.e2e.ts` | a real tap on a heavy catalog row, with the cache cleared and after a preparatory open. Requires zero blank compositor frames and ActivityTaskManager's `Displayed` within 500 ms by default. Stress Views also requires tiles across the first fully visible stage and a runtime adoption event. |
| `video.e2e.ts` | `<video>`: loadedmetadata, play() / pause() mid-clip / currentTime = 1, time updates every ~250 ms, ended, the event order (on an SM-A185N: `c2.exynos.h264.decoder`) |

Logcat: `adb logcat -s Brownfield BakeNative`.

### Stress Views first paint and frame cache

Set `E2E_ANDROID_SERIAL` and `E2E_ANDROID_DEVICE` for the test phone. From a verification
worktree, build the Release APK and run the standard catalog taps.

```sh
node examples/android-brownfield/make.ts --no-run
BAKE_BROWNFIELD_SKIP_BUILD=1 BROWNFIELD_TAP_SCREENS=stress-views \
  pnpm --filter @bake-native/e2e-tests pipeline:android-brownfield tap-first-frame.e2e.ts
```

The runtime can adopt the packaged snapshot without writing a cache entry. To measure an
on-device cache hit, package the same bytecode and assets with the Stress Views snapshot
omitted. Enable **Use cached first screens** in the app's settings. The test clears the
frame cache, opens the row, waits for a cache write, then measures the next open in a new
process and requires a reported cache hit.

```sh
stage=examples/android-brownfield/build/octane/stress-views
apk=examples/android-brownfield/app/build/outputs/apk/release/app-release.apk
backup=$(mktemp -d)
cp "$stage/manifest.json" "$stage/app.baked" "$apk" "$backup/"
rm "$stage/app.baked"
jq 'del(.frame, .files["app.baked"])' "$backup/manifest.json" > "$stage/manifest.json"
node examples/android-brownfield/make.ts --no-run --skip-bundles --skip-rust
BAKE_BROWNFIELD_SKIP_BUILD=1 BROWNFIELD_TAP_SCREENS=stress-views BROWNFIELD_STRESS_CACHE=1 \
  pnpm --filter @bake-native/e2e-tests pipeline:android-brownfield tap-first-frame.e2e.ts
cp "$backup/manifest.json" "$backup/app.baked" "$stage/"
cp "$backup/app-release.apk" "$apk"
```

Each invocation preserves a separate report, logcat, compressed raw frames and their receipt
timestamps under `tests/e2e/.e2e/android-brownfield/tap-*/`. The report includes the APK and
bytecode hashes, prewarm outcome, cache write and hit, and adoption time. Use host receipt
timestamps to order frames. `Displayed` measures intent to first window draw. Adoption time
starts at the catalog launch call.
