# Underlines and line-throughs as Chromium draws them

> **TL;DR** One core function places both lines in whole device px, and all four native hosts draw its numbers. The rule matches Chromium 159 in all 340 measured lines, and the core gives all 272 distinct results. [Some text](#not-doing) keeps the system's line.

Status: Proposed · Owner: gronxb · Date: 2026-12-24 · Type: decision

## Problem

Scope: `text-decoration: underline | line-through` with an `auto` thickness, and `text-underline-offset` (#442, #1007).

Each host had its own line-through. A 40 px text got a line of 1 px on macOS and Windows and of about 2 px on Android 14. Chromium's is 4 px.

Underlines had one rule in four copies. It rounded to whole CSS px, so on a screen above 1x the line was up to about a CSS px off.

## Decision

`decoration_lines` in `native/rust/crates/bake-core/src/text_extras.rs` is the only copy that a host draws from. All lengths are device px, y down, except `offset`.

`size` is the font size, `B` the baseline, `A` the ascent that placed `B`, `offset` a given `text-underline-offset` in CSS px.

```text
T            = max(1, size / 10)
boxTop       = floor(B - A + 0.5)                  the top of the text's box, rounded
gap          = ceil(T / 2)                         for `auto`
             = roundf(offset * scale)              for a given offset; a half goes away from zero
underline    = boxTop + round(A) + gap
line-through = boxTop + floor(2 * A / 3 - T / 2 + 0.5)
thickness    = floor(T)
x, width: the text's left edge and advance (not snapped)
```

A line has the colour of its text and is painted after the glyphs. Only macOS's painter for system fonts paints the underline before them (`text_paint.rs`), as Chromium does for every underline.

One call gives both tops and the thickness. iOS and Android ask once while they draw a line of text with both, and iOS once more for the room an underline needs. macOS and Windows ask once for each.

The core first rounds `size`, `A` and `B` to 1/64 px, Blink's layout unit. That takes away the noise of a host that comes from CSS px.

A host breaks lines and finds baselines itself, so it asks while it draws. A text with inline paint comes in pieces that the core places; for those, iOS and Android use the core's baseline and ascent. Text without a line makes no call.

| Host | How it asks | Extra cost for each lined text line |
|---|---|---|
| macOS, Windows | a Rust call, `element/text_paint/decoration.rs` | none |
| iOS | a C call, `bake_native_decoration_lines` | none that allocates |
| Android | a JNI call, `BakeDecorationLines.rule` | one call when the view records its drawing; the three numbers come back in one `long` |

Chromium's files at commit `5e16107da39e`; each path follows `https://chromium.googlesource.com/chromium/src/+/5e16107da39e/third_party/blink/renderer/`:

| Chromium source | What it gives |
|---|---|
| `core/style/text_decoration_thickness.cc` | `size / 10` for `auto` |
| `core/paint/text_decoration_info.cc` | at least 1 px, and the line-through's place `2 * A / 3 - T / 2` |
| `core/layout/text_decoration_offset.cc` | the underline's `gap` |
| `core/paint/text_fragment_painter.cc` | the rounded box top, and the paint order |
| `core/paint/decoration_line_painter.cc` `SnapYAxis` | the last rounding of top and thickness |

The tests of every host read the measured rows from [`text-lines.tsv`](../../native/rust/crates/bake-text/corpus/text-lines.tsv). A test that asks for a missing row fails. Two of its sizes, Bake Parity Sans, as top from the baseline and thickness:

| Line | Size | 1x | 2x | 2.625x | 3x |
|---|---|---|---|---|---|
| underline, `auto` | 16px | 1 (1) | 2 (3) | 3 (4) | 3 (4) |
| underline, `auto` | 40px | 2 (4) | 4 (8) | 6 (10) | 6 (12) |
| line-through | 16px | -7 (1) | -14 (3) | -18 (4) | -21 (4) |
| line-through | 40px | -17 (4) | -35 (8) | -46 (10) | -52 (12) |

## Alternatives

| Option | Why not |
|---|---|
| The same rule in CSS px, as before | differs from Chromium in 210 of the 255 lines above 1x (`CSS px rule` in E1's output) |
| Copies in Swift and Kotlin | they have to be kept equal by hand |
| Send finished numbers with the text | the core does not know the baselines of lines that a host breaks |

## Expected result

E1 needs `fonts/Ahem.ttf` of web-platform-tests, which is not in this repository. E5 and E6 call the core, so build it from the same commit first:

```sh
BAKE_RUST_SLICES=ios-sim tools/build-rust-apple.sh
# Android: needs ANDROID_NDK_ROOT; add BAKE_ANDROID_ABIS=x86_64 for an x86_64 emulator
BAKE_HERMES_ARTIFACTS=<dir> sh native/android/bakenative/build-rust.sh
```

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Chromium follows the rule | `cd tests/e2e; node parity5/underline-probe.ts <Ahem.ttf>` | `device px rule 0` in all 8 summary lines: 4 of 39 lines, 4 of 46. The probe has its own copy of the rule | ✅ 2026-12-26 |
| E2 | The core gives the measured rows | `cargo test --manifest-path native/rust/Cargo.toml -p bake-core --test text_lines` | 2 passed; the 272 rows are compared for six box tops | ✅ 2026-12-26 |
| E3 | macOS and Windows paint them | `cargo test --manifest-path native/rust/Cargo.toml -p bake-host-gpui --test text_lines_paint` | exit 0 and two `ok` lines, on a display of 1x, 2x, 2.625x or 3x. A window shows 40 px text in a system font and an app font: line-through, `auto` underline, and that underline half a device px lower | ✅ 2026-12-26 on Windows at 1x · ⏳ macOS |
| E4 | Android paints them | `sh native/android/gradlew --project-dir native/android :bakenative:testDebugUnitTest --tests '*TextLinesPlaceTest'` | 16 passed: 8 tests on API 28 and 34. The numbers come from `text-lines.tsv` instead of the core; only E6 proves the JNI call | ✅ 2026-12-26: whole Kotlin module, 2,401 tests, 0 failed, 1 skipped (`TextLinesPlaceTest` is part of it) |
| E5 | iOS paints them | `RUNNER_TEMP=<dir> node tools/apple-host-tests.ts <simulator udid> <new .xcresult path> -only-testing:BakeNativeKitTests/BakeTextLinesPlaceTests` | 4 passed, at the simulator's own scale (`label.textScale`) | ✅ 2026-12-26 at 3x (iPhone 18 Pro) |
| E6 | Android's library gives these numbers | `sh native/android/gradlew --project-dir native/android :bakenative:assembleDebugAndroidTest`, then `node tools/android-device-tests/run.ts --serial <adb serial>` | `DecorationLinesDeviceTest` passed | ✅ 2026-12-27 on API 34: 1 passed. ⏳ API 28 |

## Not doing

| Case | Chromium | Here |
|---|---|---|
| Android: line-through of right-to-left and justified text; both lines of text with several styles and no inline paint | the rule above | the system's line; the next pull request changes it |
| iOS: justified text without an ellipsis, `text-underline-offset` or a numeric font variant; labels with several styles | the rule above | the system's line; the next pull request changes it |
| A glyph crosses the underline (`text-decoration-skip-ink: auto`) | a gap in the line | the line goes through the glyph, and the CSS check refuses the property (`css-property`). The probe turned it off for 116 of the 340 lines: Ahem's underlines and given offsets |
| The "…" of an underlined text that is cut | the line ends before the "…" (159.0.8154.6: 16px, own and parent line, `nowrap` and clamps of 1 and 2 lines) | since #980 the core places many cut plain texts, and those have no line under the "…". Where the host cuts the text itself, the line still goes under it |
| A line that a parent sets | the parent's font and colour | each piece of text uses its own (#976). The 340 lines include such parents: the rule fits with the parent's font, but the hosts draw another line |
| An underline and an emoji (`PaintExceptLineThrough` runs before the glyphs) | the emoji covers the line | the line covers the emoji, except in macOS's painter for system fonts |
| `overline` | a line above the text | the CSS check refuses it (`css-text-decoration`) |
| Desktop: text behind a `backdrop-filter: blur()` | its lines are blurred with it | the blurred copy has the glyphs without their lines (`backdrop/text_composite.rs`) |

`BakeTextCoreText.swift` keeps the old underline rule, and `bake-text-windows/src/draw.rs` the font's own lines. No host paints with either.

## Risks

| Risk | Signal | Response |
|---|---|---|
| Chromium changes the rule | E1 ends with another number than 0 | read the source again, write `text-lines.tsv` again with the command at the top of `underline-rows.ts`, change the core |
