# Bouncing balls

Open **Bouncing balls** in the Brownfield app's Octane tab (`examples/bouncing-balls`) or React tab (`examples/bouncing-balls/react`), on Android or iOS. The screen starts with 100 moving circles. Each button adds or removes 10 or 100. Every circle has its own native view and receives a translation on every animation callback. The rate in the corner counts JavaScript animation callbacks per second.

The visual reference is [Roman D's Galaxy A51 recording](https://x.com/romanonthego/status/2126703691474284588). The author reported approximately 1,000 balls at 60 fps on that device. The two fixtures here share an indexed seed, six colors, diameters of 12–36 logical pixels, speeds of 80–240 logical pixels/second and independent reflections at the stage edges. These are reproduction parameters chosen for this comparison. The original post supplies the video and the author's observation.

## Standalone Release fixtures

Build both variants from the repository root. Use the standalone host for timing to avoid the extra
content from the brownfield catalog.

```sh
export PATH="$HOME/.cargo/bin:$PATH"
pnpm install
pnpm --filter @bake-native/core build

for app in examples/bouncing-balls examples/bouncing-balls/react; do
  VITE_BAKE_HTML_CONTROL=0 node packages/core/bake.ts build --root "$app" \
    --target ios,android,mac --bake --viewport 390x763
  VITE_BAKE_HTML_CONTROL=1 node packages/core/bake.ts build --root "$app" \
    --target ios,android,mac --bake --viewport 390x763 --out dist/html
done
```

The native-view bundles are in `dist/<target>` and the HTML control, the earlier `div` balls, is in
`dist/html/<target>`. Both adapters use `View` for each ball, the field and the controls row, and
`Text` for the rate and the count. React also uses `View` with `onLayout` for the stage and
`Pressable` for the buttons. Octane keeps a `div` stage because its `View` takes no `onLayout` and
its `ref` gives a `ViewRef`, not the element. It keeps `button` because it has no `Pressable`. Both
adapters share [motion.js](src/motion.js) and the stylesheet.

Octane binds each ball's transform to a signal, so both of its variants move the balls through the
direct update path, with no commit per frame. React renders every frame and sends 100 transform-only
updates through the batch, in both variants.

### Ref variant

`VITE_BAKE_VIEW_REF=1` builds a third variant for each adapter. Each ball is a `View` with a `ref`,
and the frame loop calls `setTransform` on it. This is the counterpart of the Nitro fixture's
`ViewRef.setTranslation`. Neither adapter renders or commits per frame in this variant, so React
takes the direct update path too.

```sh
for app in examples/bouncing-balls examples/bouncing-balls/react; do
  VITE_BAKE_VIEW_REF=1 node packages/core/bake.ts build --root "$app" \
    --target ios,android,mac --bake --viewport 390x763 --out dist/refs
done
```

Each ball's style declares where it starts, and every later position is a write through its ref.
The baked first frame holds the 100 ref views, and adoption creates no view. On the macOS Release
host the core reports 100 bound views, 200 after +100 and 100 after −100, with none left stale.
[View refs](../../docs/design/view-ref.md)

The Galaxy A18 and iPhone 12 numbers below, including the December 3, 2026 runs, were measured with
the HTML balls and Nitro UI 0.2.0.

Build the React web target, then run the web E2E test
(`tests/e2e/platform/bouncing-balls/motion.e2e.ts`). It checks that the balls move and that a count
change keeps the balls that were already there. It covers the default build only: check the
[ref variant](#ref-variant) by hand.

```sh
node tests/e2e/prepare.ts web --only examples/bouncing-balls/react
pnpm e2e:web platform/bouncing-balls
```

For Nitro UI use a scratch copy of the platform's Nitro UI 0.3.0 standalone app from the [coin benchmark](../../benchmarks/crypto-list/README.md). Replace its `src/App.tsx` with [nitro/App.tsx](nitro/App.tsx), and place [motion.js](src/motion.js) beside it. Its existing entry registers the exported App. Build Release with the existing app's toolchain. Record both app binary hashes and the shared motion file hash.

## Capacity and resource use

Use the same physical phone, orientation, drawable stage size, fixed 60 Hz display, thermal state and build mode for each pair. Confirm the visible count, moving circles, colors and diameter range in a separate capture. Use fresh launches at each count so earlier high counts do not bias the memory series. Alternate launch order across five pairs. Start with 100 and increase by 100 through the first sustained miss, then test the intervening counts in steps of 10. Report a lower bound if all tested counts pass.

After five seconds at the selected count, measure ten steady seconds. On Android capture Perfetto scheduler switches, process metadata and SurfaceFlinger FrameTimeline. Record the start and end on the same BOOTTIME clock as the trace. Sum scheduled CPU over every app thread, clipping slices at both boundaries, and divide by elapsed seconds. Count distinct presentations from the app's active surface over the **entire window**, including stalls. Report CPU ms/s, presented FPS and intervals longer than 25 ms, including boundary stalls. Take process PSS immediately before and after the window. On iOS use the physical process CPU/footprint probe and label display-link cadence separately from presented frames. Keep platform tables separate.

For Android, fill in [window.sql](window.sql) with the bounds, PID and exact app surface name and run it with Perfetto Trace Processor. Verify that the surface exists and the scheduler data is complete before accepting a window. A count sustains 60 Hz when each of five ten-second windows reaches at least 59 presented fps and at most 1% of intervals exceed 25 ms. Report the highest passing count and first failing count together. Preserve per-count CPU and memory even below and above that boundary. Report SurfaceFlinger and hardware-composer CPU separately on Android, and GPU execution only when the capture includes it.

Use the full surface name, including any PID and layer-id suffix, from `actual_frame_timeline_slice.layer_name`. Use the hardware-composer service's exact `process.name` for that phone. A missing layer or missing scheduler data yields no row. A known layer with no presentations during the window yields zero presentations. A null CPU field means that no scheduled slices matched that scope. SurfaceFlinger and composer totals include work for other surfaces. The GPU slice count describes device-wide trace coverage. Pricing GPU execution for this app requires attributed GPU data.

For the CPU and memory targets, compare fresh launches at the same count and stage size. Record the no-balls screen with the controls and frame callback running to measure the process floor. Keep that floor in the totals. At each passing count, report the BakeNative/Nitro ratios for whole-process CPU and end-of-window memory separately, together with the five paired differences and their range. Parity is a ratio of at most 1.0. The tenfold target requires both ratios to be at most 0.10.

## Galaxy A18

The Android comparison measures declarative and ref updates at 100 and 200 balls on a matched 360 × 640 dp stage. It includes whole-process CPU and PSS, actual app-surface presentations, cold launches, system compositor cost and per-circle motion checks. In the count sweep, Nitro sustained 500 declarative balls across five launches, using 1,162.94 CPU ms/s and 110.64 MiB of end PSS at 60.0 presents/s. A separate empty native Activity used 49.05 MiB of end PSS. [Matched A18 measurements](../../benchmarks/crypto-list/results/a18-bouncing-balls/README.md) · [A18 capacity](../../benchmarks/crypto-list/results/a18-bouncing-balls/capacity.md) · [Native window measurements](../../benchmarks/crypto-list/results/a18-bouncing-balls/native-window/README.md)

## iPhone 12 baseline

At 400 declarative balls, all 400 native views moved in both apps. BakeNative / Nitro used 357.66 / 396.68 CPU ms/s and 21.39 / 19.75 MiB of physical footprint. All four display traces ended before the scoring window. The highest count with five passing physical display captures for both apps is 300. [400-ball process measurements and incomplete traces](../../benchmarks/crypto-list/results/iphone12-declarative-balls/400/README.md)

With declarative style updates and BakeNative main-thread Hermes, both apps sustained the presentation threshold at 100, 200 and 300 balls on iPhone 12. At 300, BakeNative / Nitro used 348.60 / 392.21 CPU ms/s and 18.30 / 19.22 MiB of physical footprint. This count was tested in a separate session. Each count includes five CPU and footprint pairs and five separate actual panel captures per app. [Declarative results and fixtures](../../benchmarks/crypto-list/results/iphone12-declarative-balls/README.md) · [300-ball measurements](../../benchmarks/crypto-list/results/iphone12-declarative-balls/300/README.md)

| Declarative balls | BakeNative / Nitro CPU ratio | BakeNative / Nitro footprint ratio | CPU budget at 0.10× (ms/s) | Footprint budget at 0.10× (MiB) |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 0.672 | 0.764 | 37.45 | 1.786 |
| 200 | 0.938 | 0.484 | 39.34 | 3.291 |
| 300 | 0.889 | 0.952 | 39.22 | 1.922 |

The median whole-process CPU and physical footprint both met parity at all three counts. Both ratios exceeded 0.10 at each count. In a separate iPhone 12 measurement, an empty Release UIKit window with the same probe used 4.408 MiB of footprint, exceeding each memory budget in the table. [Empty-window measurements](../../benchmarks/crypto-list/results/iphone12-uikit-floor/README.md)

The synchronous ref comparison moves each native view before the setter returns. It includes a third BakeNative arm with one subscriber that reads every ball's position once per frame. [Synchronous ref and observable binding results](../../benchmarks/crypto-list/results/iphone12-immediate-balls/README.md)

A separate BakeNative A/B changes how the same synchronous setter receives numeric arguments through JSI. The 100-ball process CPU median fell from 82.84 to 77.63 ms/s in the same series. At 200 balls the CPU level shifted during the run and the candidate's panel capture included a 116.92 ms gap. This A/B used one valid panel capture per build and count. [Paired JSI measurements and historical control comparison](../../benchmarks/crypto-list/results/iphone12-numeric-bridge-ab/README.md)

In a subsequent iPhone 12 ref-to-ref comparison, the numeric setter used 76.79 / 191.77 CPU ms/s at 100 / 200 balls. Nitro used 64.32 / 142.62. End physical footprint was 10.80 / 12.94 MiB for BakeNative and 7.78 / 8.31 MiB for Nitro. Both apps passed five paired presentation windows per count using the same signed builds. Median swaps/s at 100 were 59.8 for both apps. At 200 they were 59.8 for BakeNative and 59.9 for Nitro. [Matched ref CPU, footprint and native motion](../../benchmarks/crypto-list/results/iphone12-immediate-balls/fresh-matched-raw/README.md) · [Completed display measurements](../../benchmarks/crypto-list/results/iphone12-immediate-balls/fresh-matched-raw/panel-continuation/README.md)

The original cross-API baseline used BakeNative's declarative signals and Nitro's ref setter. At 100 balls both apps passed all five presentation windows. BakeNative used 252.16 CPU ms/s and 13.70 MiB of process footprint. Nitro UI used 134.06 ms/s and 7.56 MiB. The 10% budgets are 13.41 ms/s and 0.756 MiB. The BakeNative zero-ball control, with the frame callback and controls active, used 15.79 ms/s and 8.44 MiB. At 200 balls Nitro passed all five presentation windows. BakeNative passed four and recorded zero swaps in the fifth. [Raw measurements, ranges, build identities and recording anomaly](../../benchmarks/crypto-list/results/iphone12-nowrap-and-balls/README.md#bouncing-balls)

The Nitro fixture calls `ViewRef.setTranslation` for each moving ball. In Nitro UI 0.3.0 the generated Apple binding forwards three numbers to Swift. The setter checks that they are finite and changes the layer matrix's translation components when the matrix differs. On Android the setter records the view for the animator, converts logical coordinates to pixels, and writes its three translation properties. These are the reference paths for profiling a translation-only update. [Generated Apple binding](https://github.com/margelo/nitro-ui/blob/0cfda909998f65adf58863c65f0ea1b7af1f000b/packages/nitro-ui-renderer/nitrogen/generated/apple/c%2B%2B/HybridViewSpecSwift.cpp#L132-L137) · [Apple setter](https://github.com/margelo/nitro-ui/blob/0cfda909998f65adf58863c65f0ea1b7af1f000b/packages/nitro-ui-renderer/Sources/NitroUIRenderer/Components/View.swift#L157-L170) · [Android setter](https://github.com/margelo/nitro-ui/blob/0cfda909998f65adf58863c65f0ea1b7af1f000b/packages/nitro-ui-renderer/android/src/main/java/com/margelo/nitro/renderer/ViewState.kt#L209-L218)
