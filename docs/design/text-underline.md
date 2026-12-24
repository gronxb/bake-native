# Underlines as Chromium draws them

> **TL;DR** An underline is one rect per run: thickness `max(1, size / 10)`, a gap of `max(1, ceil(T / 2))` below the baseline, snapped to whole CSS px. It matches Chromium 159 in all 39 cases. [Some text](#decision) keeps the system's underline.

Status: Accepted · Owner: gronxb · Date: 2026-12-12 · Type: reference

## Problem

Scope: `text-decoration: underline` with `text-decoration-thickness`, `text-underline-position` and `text-underline-offset` all `auto`, as the examples use it.

Core Text's own underline (`kCTUnderlineStyleAttributeName`) is thinner than Chromium's and not on whole pixels.
That made an underlined link fail parity5: norrow `p.link` "See all", ink ×0.888 (×0.991 on iOS with this rule, commit `d2dbb2254`).

Four places in the code hold the rule, so it needs one written source. A line-through has [a rule of its own](text-line-through.md).

## Decision

We draw an underline with Chromium's rule, in CSS px, for the run's font size `size` and the line's alphabetic baseline `B`.
`B` is unsnapped, in the coordinates the page is painted in: the document, or an inner scroller's content.

```text
T      = max(1, size / 10)              thickness
gap    = max(1, ceil(T / 2))            offset below the baseline
top    = floor(B + gap + 0.5)           whole CSS px
height = max(1, floor(T))               whole CSS px
x, width: the run's left edge and advance (not snapped)
```

The colour is the text colour (`text-decoration-color: auto`); the rect is filled after the glyphs, but before them in the desktop's painter for system fonts.
The snapping is in the page's CSS px, not device px.
At 3x a 13 px underline is 3 device px thick and starts on a whole CSS px.

A host that draws each text view into its own bitmap must draw with user space in document coordinates.
Inside an inner scroller, that is its content coordinates, without the scroll offset.

| Chromium source (main, 2026-11) | What it gives |
|---|---|
| `core/style/text_decoration_thickness.cc` `TextDecorationThickness::Resolve` | auto thickness `font_size / 10.0f` |
| `paint/text_decoration_info.cc` `ComputeThickness` | thickness at least 1 |
| `core/layout/text_decoration_offset.cc` `ComputeUnderlineOffsetAuto` | `auto` is `kNearAlphabeticBaselineAuto` in horizontal text: whole-px ascent plus `gap`, so `B + gap` |
| `paint/decoration_line_painter.cc` `DrawLineAsRect` → `SnapYAxis` | `y = floorf(y + 0.5)`, `height = max(floorf(height), 1)`, in the layer's CSS px |

Where the rule is drawn today:

| Code | Underline | Follows the rule |
|---|---|---|
| The core, `compute_underline_rect` in `native/rust/crates/bake-core/src/text_extras.rs` | the rule; macOS and Windows draw its numbers | yes, place and thickness |
| iOS, `computeUnderlineRect` in `native/uikit/Sources/BakeTextTypography.swift` | a copy of the rule | yes |
| iOS, justified text without an ellipsis, `text-underline-offset` or a numeric font variant, `native/uikit/Sources/BakeTextView.swift` | UIKit `NSUnderlineStyle.single` | no |
| iOS, a label with several styles, `native/uikit/Sources/Host/BakeHostText.swift` | UIKit `NSUnderlineStyle.single` | no |
| Android, `computeUnderlineRectCss` in `native/android/bakenative/src/main/kotlin/com/bakenative/BakeTextTypography.kt` | a copy of the rule | yes |
| Android, text with several styles, `native/android/bakenative/src/main/kotlin/com/bakenative/batch/AndroidBatchText.kt` | `Paint.isUnderlineText` | no |
| Core Text backend, `drawUnderlines` in `native/rust/apple/Sources/BakeTextCoreText/BakeTextCoreText.swift` | a copy of the rule; glyph baselines still round to whole device px | yes; linked only by `BakeTextAppleTests`, no host |
| `decorate` in `native/rust/crates/bake-text-windows/src/draw.rs` | font underline metrics, unsnapped; GPUI uses this crate only to measure | no |

Measured with [`underline-probe.ts`](../../tests/e2e/parity5/underline-probe.ts) on Chromium 159 and Bake Parity Sans.
Each size is one line of transparent underlined text, `line-height: normal`, at top `10 + n × 100.37` px.
Baselines and rows are device px; the number in parentheses is the thickness in device px.

| font-size | baseline 1x | rows 1x | baseline 2x | rows 2x | baseline 3x | rows 3x |
| ---: | ---: | --- | ---: | --- | ---: | --- |
| 10px | 22.00 | 23–23 (1) | 44.00 | 46–47 (2) | 66.00 | 69–71 (3) |
| 12px | 124.36 | 125–125 (1) | 248.72 | 250–251 (2) | 373.08 | 375–377 (3) |
| 13px | 225.73 | 227–227 (1) | 451.47 | 454–455 (2) | 677.20 | 681–683 (3) |
| 14px | 327.11 | 328–328 (1) | 654.22 | 656–657 (2) | 981.33 | 984–986 (3) |
| 15px | 428.47 | 429–429 (1) | 856.94 | 858–859 (2) | 1285.41 | 1287–1289 (3) |
| 16px | 530.84 | 532–532 (1) | 1061.69 | 1064–1065 (2) | 1592.53 | 1596–1598 (3) |
| 18px | 633.22 | 634–634 (1) | 1266.44 | 1268–1269 (2) | 1899.66 | 1902–1904 (3) |
| 20px | 735.58 | 737–738 (2) | 1471.16 | 1474–1477 (4) | 2206.73 | 2211–2216 (6) |
| 24px | 840.95 | 843–844 (2) | 1681.91 | 1686–1689 (4) | 2522.86 | 2529–2534 (6) |
| 28px | 945.33 | 947–948 (2) | 1890.66 | 1894–1897 (4) | 2835.98 | 2841–2846 (6) |
| 32px | 1050.69 | 1053–1055 (3) | 2101.38 | 2106–2111 (6) | 3152.06 | 3159–3167 (9) |
| 40px | 1160.06 | 1162–1165 (4) | 2320.13 | 2324–2331 (8) | 3480.19 | 3486–3497 (12) |
| 48px | 1270.44 | 1273–1276 (4) | 2540.88 | 2546–2553 (8) | 3811.31 | 3819–3830 (12) |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | Chromium still draws the measured table | `cd tests/e2e; node parity5/underline-probe.ts` | 39 lines (`underline rows 23..23 (… thick 1)`) whose baseline, rows and thickness equal the table above | ✅ 2026-12-12 |
| E2 | The rule predicts every measured case | the Decision formula on each E1 line, with `B` = that line's baseline / scale (CSS px); compare `top × scale` and `floor(T) × scale` | 39 of 39 start rows and thicknesses match | ✅ 2026-12-12 |
| E3 | The Core Text backend implements the rule | `native/rust/apple/Sources/BakeTextCoreText/BakeTextCoreText.swift:554-557` | `max(1, size / 10)`, `max(1, (thickness / 2).rounded(.up))`, `(baseline + gap + 0.5).rounded(.down)`, `max(1, thickness.rounded(.down))` | ✅ 2026-12-12 |
| E4 | No host links the Core Text backend | `rg -l BakeTextCoreText native/uikit native/android native/rust/crates/bake-host-gpui Package.swift` | no match, exit 1 | ✅ 2026-12-12 |
| E5 | iOS and Android have the same rule as the core | `computeUnderlineRect`, `computeUnderlineRectCss` and `compute_underline_rect` in the files of the table above | the same four lines: `T`, height, gap, top | ✅ 2026-12-24 |
| E6 | The desktop draws the core's numbers | `rg compute_underline_rect native/rust/crates/bake-host-gpui/src` | 1 match, in `decoration.rs` | ✅ 2026-12-24 |

## Risks

| Risk | Signal | Response |
|---|---|---|
| The copies of the rule drift apart | a test of one host fails, or parity5 cells with underlined links fail on ink, as norrow "See all" did | let iOS and Android ask the core, as they do for a line-through |
| Chromium changes the rule | E1 output differs from the table | rerun the probe, update the table and the formula |
| Snapping in a text view's local px instead of the page's | underlines jump 1 CSS px between views at fractional tops | draw in document coordinates, as the Decision says |
