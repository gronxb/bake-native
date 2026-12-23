Refs #493

Candidate `4a56799969dd43154692401c2f70e027f8a03b37`

Run Taffy in device pixels and return logical frames, scrolling geometry and measurement constraints to the document. Rebuild styles and clear text measurements when the display scale changes. Keep the existing Taffy rules, fixed inset handling and host `snap_edge`. The separate #450 change will address fixed-length truncation.

### Changed snapped edges

Playwright Chromium 159.0.8154.6, matching process and context scales, 101 CSS px flex column. Each row is the right edge of a left-aligned child. Main and device layout predictions use Taffy's existing 1/64 truncation and the same host snap. The tests check both against these measurements.

| Scale | Child width | Main device edge | New device edge | Chromium CSS px | Chromium device edge |
| --- | --- | --- | --- | --- | --- |
| 1.5 | 2.31% | 4 | 3 | 2.3229167461395264 | 3 |
| 2.625 | 0.57% | 1 | 2 | 0.5714285969734192 | 2 |
| 3 | 0.17% | 0 | 1 | 0.1666666716337204 | 1 |

### Nonlinear CSS math

The existing process-wide interner retains each unique simplified expression. 1x uses the source ID. Other scales store one derived expression per (source ID, exact scale bits) with a compact lookup key. Repeated moves reuse IDs. No per-window mutable global scale. The additional bound is distinct nonlinear source expressions × distinct non-1x scales seen, with no eviction. A 64-bit estimate for a new `min(Npx, 50%)` every frame is about 200 B per distinct expression on main plus 108 B per used non-1x scale here (32 B root, two 32 B children, 12 B lookup pair). Estimates exclude allocator overhead and spare capacity. Linear calc stays in Taffy's existing handle.

### Width rounding and host line fitting

Round at the common text measurement exit. Keep a binding width cap. For intrinsic advances choose the first 1/64 device-pixel grid point whose CSS f32 is at least the incoming width. A multiply followed by ceil sometimes lands *below* the advance. At 3× the f32 value 203.28646850585938 needs 39032/192 CSS px to fit.

The width test resets seed 493 at each scale, then generates 200,000 inputs in [0, 400) and 200,000 in [0, 4096), using `seed = (1664525 * seed + 1013904223) mod 2^32` and `f32(seed / 2^32 * range)`. JavaScript with Math.fround reproduced these results. The corrected calculation had zero narrowing after the device round trip and zero changes on a second application across 3.2 million samples.

| Scale | Old ceil narrowed / 200k up to 400 | Old ceil changed on second pass / 400k | Largest extra CSS px from CSS ceil then device rounding / 400k |
| --- | ---: | ---: | ---: |
| 1 | 0 | 0 | 0 |
| 1.25 | 16 | 0 | 0.0126953125 |
| 1.5 | 71 | 0 | 0.010498046875 |
| 2 | 0 | 0 | 0.0078125 |
| 2.625 | 40 | 22,661 | 0.0179443359375 |
| 3 | 128 | 0 | 0.010498046875 |
| 3.5 | 87 | 9,328 | 0.013427734375 |
| 4 | 0 | 0 | 0.01171875 |

The last column compares rounding the advance up to 1/64 CSS px before the device step against applying only the device step. The sampled maximum at 2.625× exceeds 1/64 CSS px. For 1830.767822265625 CSS px the two paths differ by three device LayoutUnits. These maxima apply to the sampled inputs.

The host code keeps the following rounding rules. Line references use `0bdbc9e7a`.

- UIKit `BakeUIKitHostTypography.swift:39–40`, `BakeFontFaceRegistry.swift:651`, `BakeTextMeasure.swift:16–19,49–50` and Android `BakeTextMeasurer.kt:83,105–123,185`, `BakeTextLayoutMath.kt:93` round shaped advances in device pixels before deciding whether the text fits on a single line. The width test models both conversion orders, including UIKit's f32 reciprocal.
- GPUI `host/measurement.rs:173–207,306–339` supplies fractional advances, with whole CSS pixels in the headless fallback. The font backend in `fonts/backend.rs:338` and shared shaping in `bake-text/src/inline.rs:779` and `bake-text/src/layout.rs:794` use the CSS grid. Their extra rounding is quantified above.
- `layout/measure.rs:181–225` retains default control widths. Fitted inputs and textareas keep their whole-device-pixel step in `doc/text_measure.rs:102,141`. Fallback text and inline paragraphs pass through the same final width conversion as native runs.

### Runtime scale changes

The document setter invalidates measurement, layout styles and retained host geometry once per actual scale change. Previously committed geometry stays in its own units until compute succeeds. Equal logical frames are emitted again to UIKit, GPUI and Android. UIKit observes scale changes and window moves at equal bounds. Android defers updates received inside a batch or layout, updates the measurer and viewport, and restores logical scroll positions after the resized content is available. Reapplying text updates the pixel font size and invalidates shaped lines, spans and shadows. Paint rebuilds borders, radii and shadows. Image insets and list item sizes are resent. No density walk or scroll snapshot is taken on unchanged commits.

### Client rectangles and host frames

[Chromium 159.0.8154.6](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.6/third_party/blink/renderer/core/layout/adjust_for_absolute_zoom.h#116) scales a completed rectangle by the f32 reciprocal of zoom. Scroll offsets divide. In a Playwright probe of 1,000 percentage boxes per scale at 1×, 1.25×, 1.5×, 2×, 2.625× and 3×, reciprocal multiplication matched 24,000 of 24,000 x, y, width and height values. Direct division differed in 3,420 components.

At 2.625×, dividing 61 device px then multiplying by 2.625 gives 60.999996 device px. A late conversion of the host frame loses the original value. When JS requests a rectangle, the existing ancestor walk uses raw Taffy components where they still describe the applied box. It composes offsets in device pixels before applying inverse zoom once. The window origin is added in CSS pixels for page nodes. The parent-relative layout event, root-relative layout event, `getBoundingClientRect()`, `measureInWindow()` and parity5 rectangle dump use this conversion. At 1× and 2× the existing CSS values are returned unchanged.

Host frame division, text constraints, snapping, hit testing and scroll calculations are unchanged. The read path adds no per-node state or extra commit traversal. Tests preserve exact applied and emitted frame values, compare Hermes reads and reproduce the three distinct readings behind seven #447 discrepancies, including a nested field after scrolling and translation.

### Why the resize fixture changed

A CSS page uses a block root with automatic height and a viewport-sized minimum. The original `height: 100%` scroller expanded to its content. With the default 8px body margin, the entire document measured 616px. The same fixture produced these measurements on GPUI and UIKit at `385eade13` and on an Android API 36 emulator at `d8120a084`.

```text
Root498 GPUI available=300 applied=300 layout=616 client=616 document=616 scroller=304x600 content=600
Root498 iOS available 300.0 applied 300.0 client 616.0 document 616.0 scroller 304.0 600.0 content 600.0
Root498 Android available=300.1905 applied=300.1905 layout=616.0 document=616.0 scroller=[8,8,304,600] content=[8,8,304,600]
```

The test resets the body margin and uses `100vh` so the scroller follows the window. A media query grows the content from 480px to 600px on either resize. Both tests first require a 320×300 scrollport, overflowing content, a 180px range and an actual 116px offset. On `e747ed084`, the handler then read the old 300px height instead of 200px on window resize and clamped to 180px instead of 296px on a scale change. All five resize tests passed on `9630db477`. The one-commit test guards the case with no mutating handler. The measurement probes and JNI instrumentation are excluded from this PR.

### Known limits

The #492 comparison used 3,600 pairs per scale per revision. At 2.625× the mismatches fell from 75 to 6, at 3× from 37 to 0. Both 1× and 2× had zero mismatches. The six remaining 2.625× pairs use left device widths 181, 186, 202, 207, 223 or 228 and right width 122. In the first case the re-scaled components plus a 15.75px gap round to 318.7499694824219 in f32. The JS read conversion leaves internal flex calculations unchanged. No epsilon or flex rule change is included.

The five cases of the iOS test `SnappedMultilineTests` (#514) reproduced on both main `31b367050` and `db1496aac`. In the image check of `4a5679996`, the "after a forced break" case is unchanged. This PR does not fix it, it stays with #514. They are red on #450 (`4740b756f`) too. That test sets the box itself, without the core, so it does not say what #450 changes.

### Validation and performance

Local repository, dependency, Kotlin, Swift, C API, changeset, names and host-coupling checks passed on `4a5679996`. Windows builds use an exclusive slot.

In the initial 40 alternating pairs on the Mac mini against `31b367050`, all core medians on `db1496aac` were within the 3% limit. The largest measured cost was **+1.3% for the first commit at 3×**.

The first round of 40 pairs on `4a5679996` had no row above 3%. Some rows could not answer, because their base-against-base range was wider than 3 points. The two `.active ~ .item` rows (−1.7% with 128 children, −1.1% with 512) are not repeated, because this PR does not touch the code they run. The text, scroll and "balance five words" rows were repeated as below. The iOS "one paragraph" row (+0.7%) was repeated with a larger batch, see "Repeated iOS text rows".

#### Repeated core rows

40 pairs of base against base, then 40 pairs of base against head, 80 of 80 runs valid in both series. The bench branches are `b8d93f4f0` (production code of `31b367050`) and `af83103c4` (production code of `4a5679996`), with an identical bench patch. The limit is 3%. "Control" is the width of the base-against-base 95% range in percentage points. A row with a control wider than 3 points cannot prove the limit.

| Row | Base → head (ns) | Median difference [95%] | Control | Result |
| --- | --- | --- | ---: | --- |
| `text-edit-2.625x` | 133.79 → 135.24 | +0.9% [−0.3, +2.5] | 2.3 | Pass |
| `color-2.625x` | 784.87 → 787.09 | +0.1% [−0.7, +1.3] | 2.5 | Pass |
| `balance-five-words` | 1428.02 → 1443.81 | +1.1% [−0.5, +2.9] | 2.0 | Pass |
| `scroll-edit-2.625x` | 12.23 → 12.27 | +0.4% [−3.3, +2.9] | 4.2 | No slowdown found, 3% limit not proven |
| `idle-commit-after-text-1x` | 10.33 → 9.77 | −5.8% [−6.8, −4.1] | 3.5 | No slowdown found, 3% limit not proven |
| `idle-commit-after-text-2.625x` | 10.61 → 10.29 | −4.2% [−6.9, −0.8] | 3.2 | No slowdown found, 3% limit not proven |
| `idle-commit-after-text-3x` | 10.54 → 10.34 | −4.3% [−5.9, +0.6] | 4.3 | No slowdown found, 3% limit not proven |
| `idle-commit-after-scroll-1x` | 12.06 → 11.67 | −3.3% [−5.1, −1.5] | 4.0 | No slowdown found, 3% limit not proven |
| `idle-commit-after-scroll-2.625x` | 12.08 → 11.75 | −2.5% [−4.7, +0.1] | 3.5 | No slowdown found, 3% limit not proven |
| `idle-commit-after-scroll-3x` | 12.00 → 11.75 | −1.9% [−3.2, +1.2] | 4.4 | No slowdown found, 3% limit not proven |

The two `*-edit` rows time a change of a fixed-size text or a stored scroll offset together with its commit. The `idle-commit-*` rows time only a commit with nothing to do. They are not the cost of a text change or a scroll step, and their lower medians are not claimed as a speedup. The colour row covers a commit without layout, where the layout environment is now set at the start of the commit.

#### Repeated iOS text rows

iPhone 17 Pro simulator, iOS 26.4.1, batch 400. Base `31b367050`, head `4a5679996`. 40 pairs of base against base, then 40 pairs of base against head, 80 of 80 runs valid in both series. The limit is 3%, and "Control" has the same meaning as above.

| Row | Base → head (ns) | Median difference [95%] | Control | Result |
| --- | --- | --- | ---: | --- |
| `one` (one paragraph) | 1788 → 1796 | +0.48% [−0.39, +1.60] | 1.80 | Pass |
| `all` | 74521 → 75041 | +0.75% [0.00, +1.13] | 1.59 | Pass |
| `flex` | 1381688 → 1380833 | +0.11% [−0.37, +0.40] | 0.53 | Pass |

#### Reading a rectangle gets slower with depth

Median ns per read at 50 levels, 5 alternating pairs after two control runs of the base. Base `9630db477`, head `a96e52c50`. The code of the read is the same in `4a5679996`. The accepted limit was +1 µs per read.

| Scale | Base → head (ns) | Paired difference |
| --- | --- | --- |
| 1× | 391 → 461 | +74 ns, +18.9% |
| 2.625× | 409 → 638 | +231 ns, +56.4% |
| 3× | 410 → 624 | +222 ns, +55.3% |

#### Images on `4a5679996`

A density change on iOS (2× → 3×) is pixel-identical to a fresh start at the new scale. On macOS, 0 pixels differ below the title bar, including the bottom 14 px and the corners, in all four cases (React and Octane, 2× → 1× and 1× → 2×). The only difference in the whole window is at x 12–72, y 12–26, where the three window buttons are. They look different in an active and an inactive window. The change came from a test override, not from moving a window to another display. The app-inline images are unchanged against those of #441.

#### Open checks

| Check | Baseline | Candidate | Result |
| --- | --- | --- | --- |
| Android arm64 text and `scroll-offset` rows, allocation results | `31b367050` | `4a5679996` | Pending |
| Android unit tests on Windows | — | `4a5679996` | Pending |
| Android scale-change images | Fresh at target scale | Changed at runtime | Pending, not captured yet |
| GPUI suite on Windows | — | `4a5679996` | Pending |
| Core and Hermes suites | — | Pushed head | Open until the CI job "Signal Engine, Hermes Conformance & Rust Workspace (macOS)" finishes |
| iOS suite | — | Pushed head | Open until the CI job "Apple Host & iOS Simulator (macOS)" finishes |

No suite result exists for `4a5679996` yet. The last full local run of `bake-core` and `bake-css` had 909 passed, 0 failed and 1 ignored. It finished about one minute before `3014005ff` was committed, so it belongs to the working tree of that time and not to a recorded commit. Core and CSS code changed after it, so it does not cover this head.
