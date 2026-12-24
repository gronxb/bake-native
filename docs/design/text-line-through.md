# Line-throughs as Chromium draws them

> **TL;DR** A line-through is one rect: thickness `max(1, size / 10)`, placed from the rounded top of the text's box, on whole CSS px. The core computes it, and hosts draw it except where the system draws the text. Chromium 159 matches in all 114 lines.

Status: Proposed · Owner: gronxb · Date: 2026-12-24 · Type: decision

## Problem

Scope: `text-decoration: line-through` with an `auto` thickness (#442).

Each host had its own rule. A 40 px text got a line of 1 px on macOS and Windows and of about 2 px on Android 14. Chromium's is 4 px.

## Decision

The core has one function, `compute_line_through_rect` in `native/rust/crates/bake-core/src/text_extras.rs`. All lengths are CSS px, y down.

`size` is the font size, `B` the baseline. `A` is the ascent that placed `B`.

```text
T         = max(1, size / 10)
boxTop    = floor(B - A + 0.5)                     the top of the text's box, rounded
top       = floor(boxTop + 2 * A / 3 - T / 2 + 0.5)
thickness = max(1, floor(T))
x, width: the text's left edge and advance (not snapped)
```

The rect has the colour of the text and is painted after the glyphs. The snapping is in CSS px, not in device px.

The core rounds its inputs to 1/64 px first, Blink's layout unit. Without that, 30 px divided by an uncommon density loses a pixel of thickness.

A host breaks lines and finds baselines itself, so it asks the core while it draws:

| Host | How it asks | Extra cost for each struck line |
|---|---|---|
| macOS, Windows | a Rust call, `element/text_paint/decoration.rs` | none |
| iOS | a C call, `bake_native_line_through` | none that allocates |
| Android | a JNI call, `BakeLineThrough.nativeRect`; both numbers come back in one `long` | one JNI call when the view records its drawing, no object |

Text without a line-through makes no such call. An inline piece on iOS and Android uses the ascent that the core sent with it.

| Chromium source (commit `5e16107da39e`) | What it gives |
|---|---|
| `paint/text_decoration_info.cc` `ComputeLineThroughLineData` | the place `2 * A / 3 - T / 2` below the box top |
| `paint/text_fragment_painter.cc` | the box top, rounded to a whole CSS px |
| `paint/decoration_line_painter.cc` `SnapYAxis` | the last rounding of `top` and `thickness` |

Measured with [`underline-probe.ts`](../../tests/e2e/parity5/underline-probe.ts): rows in device px, thickness in parentheses. Ahem is `fonts/Ahem.ttf` of web-platform-tests; it is not in this repository.

| Font, size, ascent | rows 1x | rows 2x | rows 3x |
|---|---|---|---|
| Bake Parity Sans 12px, 14 | 19–19 (1) | 38–39 (2) | 57–59 (3) |
| Bake Parity Sans 16px, 19 | 123–123 (1) | 246–247 (2) | 369–371 (3) |
| Bake Parity Sans 20px, 23 | 225–226 (2) | 450–453 (4) | 675–680 (6) |
| Bake Parity Sans 40px, 46 | 341–344 (4) | 682–689 (8) | 1023–1034 (12) |
| Ahem 40px, 32 | 832–835 (4) | 1664–1671 (8) | 2496–2507 (12) |

## Alternatives

| Option | Why not |
|---|---|
| Copy the rule into Swift and Kotlin, as for underlines | three copies to keep equal |
| Send finished numbers with the text | the core does not know the baselines of the lines that a host breaks |
| Leave out the rounding of the box top | wrong in 18 of the 114 lines |

## Expected result

E5 and E6 call the core, so build it from the same commit first: `BAKE_RUST_SLICES=ios-sim tools/build-rust-apple.sh` for iOS, `sh native/android/bakenative/build-rust.sh` for Android.

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Chromium follows the rule | `cd tests/e2e; node parity5/underline-probe.ts line-through <Ahem.ttf>` | 114 lines with `ok`, last line `line-through: 0 differ from the rule` | ✅ 2026-12-24 |
| E2 | The core has the rule | `cargo test --manifest-path native/rust/Cargo.toml -p bake-core --lib line_through` | 4 passed | ⏳ |
| E3 | macOS and Windows paint it there | `cargo test --manifest-path native/rust/Cargo.toml -p bake-host-gpui --test line_through_paint` | `ok` twice, 17 px above the baseline and 4 px thick | ⏳ |
| E4 | Android paints it there | `sh native/android/gradlew --project-dir native/android :bakenative:testDebugUnitTest --tests '*LineThroughPlaceTest'` | 6 passed: 3 tests on API 28 and 34 | ⏳ |
| E5 | iOS paints it there | `RUNNER_TEMP=<dir> node tools/apple-host-tests.ts <simulator udid> <new .xcresult path> -only-testing:BakeNativeKitTests/BakeLineThroughPlaceTests` | 2 passed | ⏳ |
| E6 | Android's library gives these numbers | `sh native/android/gradlew --project-dir native/android :bakenative:assembleDebugAndroidTest`, then `node tools/android-device-tests/run.ts --serial <adb serial>` | `LineThroughDeviceTest` passed | ⏳ |

## Not doing

- Text that the system draws keeps the system's line. The next pull request changes that:
  - Android: right-to-left text, justified text and text with several styles
  - iOS: justified text without an ellipsis, `text-underline-offset` or a numeric font variant, and labels with several styles
- A line that a parent sets uses the parent's font and colour in Chromium. Here each piece of text uses its own (#976).

## Risks

| Risk | Signal | Response |
|---|---|---|
| Chromium changes the rule | E1 ends with another number than 0 | read the source again, change the core function and this page |
| A text view starts on a fraction of a CSS px | its line is 1 CSS px off Chromium's, because a host rounds in the view's own coordinates | give the core the view's place in the document |
