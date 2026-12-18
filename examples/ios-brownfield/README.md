# iOS brownfield example

An existing UIKit app (`UINavigationController` with a native table screen) that embeds BakeNative
screens through **BakeNativeKit**: **Brownfield** (target `iOSBrownfield`, bundle id
`com.bakenative.examples.brownfield`).

Open **Examples**, choose a category and an example, then choose **React** or **Octane** when
both are available. A single-renderer example opens directly. Each screen carries its own renderer
in the same installed host. **Native Modules** opens the native module checks.

The host reads `examples.json` from both `App/ReactBundle` and `App/OctaneBundle`. The
[shared catalog](../brownfield-catalog.json) also drives [Android](../android-brownfield/README.md).
E2E tests can open either renderer directly with `-BakeE2EOpen react/<name>` or
`-BakeE2EOpen octane/<name>`. Explicit renderer launches keep the flat list for timing tests.

**Embedded in a native app**: the usual brownfield shape, an Octane or React section in the middle
of the app's own screens (`App/EmbeddedDemos.swift`; the section is `examples/brownfield-embed` in
Octane, `examples/brownfield-embed/react` in React, which has the order screen
only: a React build always bakes its first screen, and one bundle bakes one card):

- **Order screen in UIKit**: an inset grouped `UITableView` under a large title. A native order
  summary card and a native segmented control (delivery speed) on top, the Octane live delivery card in a cell, then native item and help rows that
  push native screens.
- **Home screen in SwiftUI**: a SwiftUI `List`. A greeting and a range picker on top, the Octane
  steps chart in a row, then SwiftUI workout rows.

The whole screen scrolls as one. The app-owned `EmbeddedBakeNativeView` (UIKit) and
`BakeNativeRootSurface` (SwiftUI) both set `fitsContent = true` on a `BakeNativeRootView`.
The table cell follows the UIKit view’s intrinsic height, and the SwiftUI wrapper sizes its
`List` row from `onContentHeight`.

Every change that crosses is made easy to see. The native header (the order summary, the
greeting) is pinned on top, under the navigation bar, so it is in sight while the Octane card
below changes it. A change from the card plays a cue on the native value (`App/ChangeCue.swift`):
a light haptic, the new value rolling in (`contentTransition(.numericText())`, a push transition
in UIKit), a 0.15 s bounce to 1.06, an accent wash fading over 0.8 s and an "Updated from Octane"
pill for 1.5 s; the card's hint line reads "↑ Sent to native". The other way, a native control
washes and bounces the card's headline and shows "Updated from native" (CSS transitions on
background-color, transform and opacity). With Reduce Motion (or `prefers-reduced-motion`) only
the colour wash and the labels remain.

Values cross both ways:

- Native -> JS: host events. The segmented control and the picker call
  `sendEvent(_:json:)` on the view; the card listens with `host.on`.
- JS -> native: a native module of the screen, declared in a spec
  (`examples/brownfield-embed/native/order-screen/OrderScreen.native.ts`, `activity-screen/`).
  `bake native link` (build-octane.sh) generates their Swift contracts (in the `BakeNativeAppModules` package) and
  `AppModules/BakeNativeBundleModules.swift`; each screen creates its module with what it needs and
  passes it, `BakeNativeBundleModules.root(orderScreen: OrderScreenModule(screen: self))` (or the
  SwiftUI screen's `ObservableObject` model), which the module holds weakly. The card's buttons
  call `native.OrderScreen.setTip(2)` or `native.ActivityScreen.showDay('Sat', 11200)` from their
  handlers, and the native header changes: the order total and drop-off, the greeting's day. Sync
  members are called on the JS thread and queue the UIKit / SwiftUI change on main. In
  brownfield, JS -> native is a native module of the screen, not an app-wide channel. One bundle
  serves both screens, so the card guards each call with `hasNative('OrderScreen')`: each module
  is an optional parameter of `root(...)`, and a screen without it runs without it.
  Types: `bake native types --root examples/brownfield-embed` (from the specs).
The outline button in the navigation bar draws a dashed outline and an "Octane" tag over the
section (off by default).

**BakeNative screens**: every example below, each a whole screen. The plain UIKit and SwiftUI
screens the open latency trace compares against (`native`, `uikit`, `swiftui`) are not on the
home screen; `-BakeOpenTrace` opens them by name.

Octane examples include


| Row | Example |
| --- | --- |
| Starter app | `examples/app`: counter, todo list, transit and stats screens |
| Markets showcase | `examples/showcase`: 5,000 live coins in a List, gradients, motion |
| Native header | `examples/navigation`: the system navigation bar over a CSS page (`Header`) |
| shadcn/ui | `examples/shadcn`: a settings screen from shadcn/ui components, one to three columns by width |
| UI SDK dashboard | `examples/ui-sdk-showcase`: a release dashboard on `@ui-sdk/core` primitives, responsive |
| Pretext text layout | `examples/pretext`: Pretext's editorial, bubbles and 10k-chat demos on `@bake-native/octane` |
| Stress views | `examples/stress-views`: 600 to 4,800 native views, 400 of them moved every frame by inline `transform` |
| Bouncing balls | `examples/bouncing-balls` moves every ball on every animation frame. Buttons add or remove 10 or 100. |

The React catalog (each `app.baked` is always bundled: a React native build always bakes one) has a
React version of every Octane screen but the starter app, at `<the Octane example>/react`, on the Octane app's data
and stylesheet (`.tsx` on `@bake-native/react`). A port keeps copies of the media and native specs
it uses (bake build bundles media from inside the project only), and `tools/check-brownfield.ts`
fails when a copy differs from its Octane original. Besides the ports:

| Row | Example |
| --- | --- |
| Studio board | `examples/react-shadcn-base`: shadcn/ui with Base UI and Tailwind v4 on `@bake-native/react` |
| Coin list | `examples/react-coin-list`: the React coin list of `benchmarks/crypto-list` (its `CoinRow` in a `List`) on the showcase's 5,000 generated coins, about a tenth of the rows on screen getting a new price each second |
| Holo Cards | `examples/holo-cards/react`: the Holo Cards app in React (foil pack, tilt, pinch, twist, flip), its moving parts `View`s written through refs each frame |
| Order screen in UIKit | `examples/brownfield-embed/react`: the live delivery card in React inside the UIKit order screen |

What differs from the Octane version: a value Octane binds to a node (a signal handle in the
markup) is read with a hook in React, so a change renders the component that reads it (Norrow's
store, `useSyncExternalStore`). The Home screen in SwiftUI has no React
version (see the embedded section above).

Each one opens in an `BakeNativeViewController` pushed on the app's navigation stack (subclassed to
add a launch-metrics HUD).

The app depends on the root `BakeNative` package (product `BakeNativeKit`) through a local package
reference. No C++ interop is needed in the app.

## Build and run

```sh
# 1. Compile every example for iOS (bake build --target ios) into App/ReactBundle/<name>/ (the
#    React catalog) and App/OctaneBundle/<name>/ (the Octane catalog). Re-run whenever an example changes.
#    BAKE_APP=<dir> bundles just that app for Octane (the React catalog is then empty). The rows
#    are examples/brownfield-catalog.json, the catalog examples/android-brownfield shares.
examples/ios-brownfield/build-octane.sh

# 2. Generate the Xcode project (XcodeGen; project.yml is the source of truth).
cd examples/ios-brownfield && xcodegen generate

# 3. Build, install, launch on an existing simulator.
xcodebuild -project iOSBrownfield.xcodeproj -scheme iOSBrownfield \
  -destination 'platform=iOS Simulator,id=<UDID>' -derivedDataPath build build
xcrun simctl install <UDID> build/Build/Products/Debug-iphonesimulator/iOSBrownfield.app
xcrun simctl launch <UDID> com.bakenative.examples.brownfield
```

Launch metrics are logged with the `[BakeNative]` prefix:

```sh
xcrun simctl spawn <UDID> log stream --predicate 'process == "iOSBrownfield" AND eventMessage CONTAINS "[BakeNative]"'
```

## Font

The whole app draws in [Geist](https://vercel.com/font) (SIL OFL 1.1), from the files
`packages/core/fonts` ships:

- **Octane screens.** Most examples use the host catalog’s Geist fonts on iOS and Android.
  The catalog prepends its own Geist stylesheet, including Geist Mono for the Starter app.
  Its `geist.css` sets `--font-sans`, `--font-mono` and the root font family. Set `BAKE_FONT=system`
  to use the example screen’s usual font on iOS. An app that owns its fonts, such as
  [the shadcn example](../shadcn/bake.config.ts), declares its faces in `bake.config.ts`.
- **UIKit chrome.** `project.yml` copies `Geist-Variable.ttf` and `GeistMono-Variable.ttf` into the
  app. `AppFont.install()` (at launch, not in the `-BakeE2EOpen` test mode) registers them with `CTFontManager` for the process and
  sets the navigation bar, bar button and segmented control fonts. The catalog rows and headers,
  the launch HUD and the natively written Starter screens use `AppFont.font(_:_:)`, which sets
  the variable face's weight axis to the CSS weight so UIKit and Octane draw the same instance.

## First frame caching

The bundle ships no `app.baked`. On the first open, Hermes mounts the screen from scratch
(`booting → mounted`). BakeNativeKit then encodes the frame from the live tree with UIKit metrics and
stores it in `Caches/BakeNative/Frames`, keyed by the HBC hash and the viewport width. Later opens,
including after a relaunch, draw that frame with no JS and adopt it once Hermes boots
(`frame → booting → adopted`, with 0 views created). Tap **Clear cached frames** to start over.

## Hydration delay (demo)

**Hydration delay** in the developer settings (Off, 1s, 3s, 5s; kept in UserDefaults across
launches, Off by default) holds each example's first-screen snapshot that
long before JS runs. You can watch the static snapshot, then the moment Hermes takes it over.

- The screen opens with `HydrationStrategy.never` and calls `BakeNativeRoot.hydrate()` (public
  BakeNativeKit API) once the delay is over. Hermes does not load or run `app.hbc` before that.
  `.after(milliseconds:)` would not do it: it runs the bundle at once and only defers the
  adoption.
- The countdown starts when the snapshot is on screen (`LaunchMetrics.Phase.frame`). A text item
  in the navigation bar's trailing items shows "hydrating in 3s", then "hydrating…", and goes
  away once JS has adopted the snapshot. It is host UIKit outside the page, so it covers nothing
  the page draws and the page's own pixels do not change.
- The launch report ("frame → hydrating → adopted · drawn 33 …") is one line on a translucent
  strip in the bottom safe-area inset, above the home indicator. It shrinks, then truncates in the
  middle, instead of wrapping onto the content.
- **No snapshot:** an example with no baked `app.baked` and no cached frame yet has nothing to
  hold. It mounts from JS right away, as with no delay, and the badge reads "no snapshot · no
  delay" for 2 seconds. Build with `BAKE_FRAME=1 build-octane.sh` so that every example has a
  snapshot on its first open. Otherwise the delay applies from the second open, when the frame
  cache has the frame.
- Only screens opened from the catalog get the delay. Test and trace launches (`-BakeE2EOpen`,
  `-BakeOpenTrace`) ignore it, so `tests/e2e/flicker` is unaffected.

## Developer settings

(Info.plist has `CADisableMinimumFrameDurationOnPhone`: without it a ProMotion iPhone caps
CADisplayLink, and so the BakeNative core driver, at 60 Hz. The settings' Display row shows the
screen's maximum frame rate.)

The gear button on the catalog opens the developer settings, a native inset grouped list. Every
setting is kept in UserDefaults, is off or System by default, and applies from the next example
opened (appearance and text size at once). Test and trace launches (`-BakeE2EOpen`,
`-BakeOpenTrace`, `-BakePrewarmBench`) ignore all of them.

| Setting | What it does (public API) |
| --- | --- |
| Hydration delay | Holds the first screen before JS runs (above) |
| Use cached first screens | `BakeNativeView.Options.cachesFrames` for screens opened from the catalog |
| Clear cached first screens | `BakeNativeFrameCache().removeAll()` |
| Appearance | System / Light / Dark: the window's `overrideUserInterfaceStyle` |
| Text size | System / Smaller / Larger: the window's `traitOverrides.preferredContentSizeCategory` (iOS 17+) |
| Full-width back swipe | Off (default): screens pop from the left edge only. On: iOS 26's content swipe (`interactiveContentPopGestureRecognizer`) pops from a swipe anywhere, except on horizontal content (a scrolling strip, a slider), which keeps its swipe. Applies at once |
| Perf monitor | Floating FPS and memory readout in Debug builds |
| Debug strip | The one-line launch report at the bottom (off by default) |
| Build | The commit build-octane.sh recorded (`OctaneBundle/build.json`), `BakeNativeRuntime.version`, `BakeHostABI.schemaDigest`, `BakeNativeRuntime.batchDigest`, `BakeNativeRuntime.bytecodeVersion`, the first bundle's `app.hbc` hash from its manifest, the screen's `maximumFramesPerSecond` |
| Reset all settings | Every setting back to its default |

### Perf monitor

In a Debug build, open the catalog gear and turn on **Perf monitor**. The setting
takes effect immediately and persists until you turn it off or reset settings.
Release builds omit the switch and monitor.

Drag the capsule to move it. Tap it for frame intervals, UI FPS and the last
30 samples of process memory footprint. Orange bars mark estimated missed
refreshes. On a BakeNative screen the panel also shows first commit, layout, Hermes
startup, evaluation and adoption metrics.

The monitor detects the visible BakeNative root automatically. **Open** and **Close**
mark its bundle on all three graphs over the last 30 seconds. The signed value in the
capsule and **since open** compare process memory with the sample before detection.
Back in the catalog, **since monitor start** compares against the first sample.

## Test mode

`tests/e2e/flicker` launches the app with `-BakeE2EOpen <example>` (open that example directly,
animations off, no HUD), `-BakeE2ESource cache|v4` (only the on-device frame cache, or only the
bundled `app.baked` from `BAKE_FRAME=1 build-octane.sh`) and `-BakeHydration manual` (hold the
snapshot until `notifyutil -p com.bakenative.hydrate`). The screen writes its launch state to
`Documents/bake-e2e.json`. See `OctaneScreens.swift` (`E2E`).

## Open latency trace

`-BakeOpenTrace app,showcase` (optionally `native` for a plain UIKit screen, the floor) opens each
example from the catalog with the real animated push, `-BakeOpenTraceN <n>` rounds (default 30),
without and with a prewarm, and with the first screen's bitmaps drawn in parallel or in Core
Animation's display pass (`-BakeOpenTraceAB 0`: parallel only). Each open records, on one clock:
the screen's lifecycle, BakeNativeKit's steps (`BakeNativeTrace`), Core Animation's commit phases and
whether the content is in the transition's first commit. Results go to
`Documents/bake-open-trace.json`. It works on a device without Instruments. The commit phases use a
private Core Animation call, compiled only into a build made with
`SWIFT_ACTIVE_COMPILATION_CONDITIONS='$(inherited) BAKE_OPEN_TRACE'`:

```sh
xcrun devicectl device process launch --device <udid> --terminate-existing \
  com.bakenative.examples.brownfield -- -BakeOpenTrace native,app,showcase -BakeOpenTraceN 30
xcrun devicectl device copy from --device <udid> --domain-type appDataContainer \
  --domain-identifier com.bakenative.examples.brownfield --source Documents/bake-open-trace.json --destination .
```
