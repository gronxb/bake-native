Closes #294

### Root Causes
1. **Anonymous `#text` run font/synthesis loss (`bake-core/src/doc/inline_text.rs`)**: Anonymous `#text` child runs (`css_computed == None`) fell back to default `["system-ui"]` with `font_synthesis: true`, causing `inbox` text overlaps, `app-inline` wrap/line-height drift, and `app-rtl` vertical cascade onto `.para.arabic` / `.strip`.
2. **Multi-family CSS fallback truncation (`bake-core` + GPUI)**: `ParagraphState::resolved_runs()` passed only the first font family, dropping fallback families (`"Bake Parity Hebrew"`, `"Bake Parity Arabic"` in `app-rtl`).
3. **No shared paint commands for inline boxes or positioned inline text fragments (`bake-host`, `bake-core`, GPUI, UIKit, Android)**: Inline pills/badges/borders/dots were never emitted in `PaintSpan`; `geometry::edges()` mapped physical `[left, right]` into `[inline-start, inline-end]` even in RTL; `CHostVTable::with_paint()` fixed 7-item buffer dropped larger paint spans.
4. **Wrapped inline span line-count reporting (`bake-core/src/doc/layout_dump.rs`)**: Re-measured wrapped spans inside their union box instead of using distinct fragment line counts.

### Summary of Changes (Reference-First: W3C CSS Inline / CSS Break 3 §5.4 `slice`, Lynx `render_inline_text.cc`)
- **Shared paint protocol (`bake-host`)**: Added `INLINE_BOX = 11` and `INLINE_TEXT = 12` 64-byte `PaintItem` tags + pure 1/64 px `LayoutUnit` width packing (no change to the `wire_ops` structs) and `Vec<u32>` spill in `c_vtable.rs`.
- **Core (`bake-core`)**: Pure `doc/inline_text/boxes.rs` (CSS Break 3 §5.4 `slice` split edge/corner suppression + surrogate-pair-safe `utf16_to_utf8_range`); anonymous `#text` inheritance of ancestor `css_computed` + full CSV font fallback; fixed RTL `[inline-start, inline-end]` edge mapping; emit/decode `INLINE_BOX`/`INLINE_TEXT` and exact wrapped inline span `lines`.
- **All 4 Native Hosts**: GPUI (Windows + macOS), UIKit (`BakeInlinePaint.swift` — internal only, 0 Swift API changes), and Android (`BakeInlinePaint.kt` — preserves `BatchAllocationTest` 0 B budget) all consume the same shared `INLINE_BOX` / `INLINE_TEXT` paint commands.
- **C API, one change:** `bake_native_doc_set_styled_text_hooks` takes a fourth argument, `BakeNativeEllipsisWidth` (`bake_native_host.h`). It gives the width of the "…" a cut line ends in, and may be null. Only UIKit installs it. The type of the normal measuring callback is unchanged.
- **Unit tests** in Rust, Swift and Kotlin + changeset `.changeset/inline-text-box-padding-borders.md`.

### Known limit: ellipsis with negative margins (differs from Chromium)
Nothing after the first item that does not fit is shown. This is our rule, not a Chromium match: with a negative margin, Chromium can keep the pulled-back item and draw `…` over earlier text.

Measured in Chromium 159.0.8154.6, `white-space: nowrap; text-overflow: ellipsis`, 150px box. The line is a text, then `x` with `margin-left: -100px`, then an 80px `inline-block`:

| Item | Chromium, x in px | BakeNative |
|---|---|---|
| Earlier text (ink) | 1.75–146.75, not cut | cut before `…` |
| Pulled-back `x` (ink) | 109.5–116.25, shown | not shown |
| `…` | 116.75–133.7, over the earlier text | after the cut text |

### Not in this PR
- **Clamped border (#519):** Chromium draws the start of the hidden third line, its top border too, in the bottom padding of a two-line clamp under `overflow: hidden`. We stop at the clamp on every host.
- **Border styles:** one style per element; other styles are refused by the build, #599. Imported stylesheets: see #608. The parity5 screen `app-inline-borders` no longer covers dashes, because they are refused (#599). Its pills now have solid borders with a different color and width on every side.
- **Dashes (#515):** the dashes of inline borders do not have Chromium's lengths and gaps yet.
- **"…" on macOS (#522):** it is measured as text and can be the font's Latin glyph, in plain text too, so a line can lose one letter more than in Chromium. By reading the code, not seen on a Mac yet.

### Commit bench
This branch is now on `main` at `7a28dde29` (#447). The next Android bench and the byte comparison use that commit as their base. **Every number below that names `577e8031b` was measured before that, against that older base.**

Base: the merge base `577e8031b`. Head: the code of `3e8941063` plus the corner radius fix (`b94625653`). Mac mini, release build. The limit is 3%.

**Core only** (median, 21 interleaved rounds in run 2, 22 in run 1)

| Row | Run 2 | Run 1 |
|---|---|---|
| `single/text` | 0.0% | +1.1% |
| `single/color` | −0.9% | −0.9% |
| `mixed/text` | −3.2% | −2.6% |
| `mixed/color` | −5.6% | −5.5% |
| `mixed/resize` | −6.8% | −5.4% |
| `mixed/rootbg` (background change behind mixed text) | **+9.6%** | **+14.0%** |
| `pill/text` | −1.2% | −0.6% |
| `pill/color` | −3.2% | −2.7% |
| `pill/bg` | −88.6% | −88.6% |
| `ellipsis/text` | −2.2% | −2.6% |
| `mixed/mount` | +0.5% | +1.5% |
| `pill/mount` | +2.2% | +3.1% (noisy) |

- **Cause of the `mixed/rootbg` slowdown:** painting clamps the corner radii of every box, and in this PR the compiler no longer inlines that function. The row was about +50% at `3e8941063`. Square corners now skip the clamp, and the result is the same bit for bit.
- **What is left:** about 2 ns per paragraph on that one row (21.9 → about 24 ns). The clock step is 1 ns per paragraph. Forced inlining (+9.2%) and removing the inline-item count (+9.1%) did not remove it, and we found no single cause.
- **Condition for accepting it:** a full background-change commit, with the real host call, is at most 3% slower than the base.

**Full background-change commit, with the real host call**

iOS simulator on the Mac mini, `efa172238` against `577e8031b`. 40 pairs, all counted, and the side that goes first alternates. `7195edf0e` differed only in the shadow string of one test when this was measured. "Change" is the median of the paired differences.

| iOS, one commit | Base | This PR | Change | Middle half of the pairs | 95% range of the median |
|---|---|---|---|---|---|
| 40 plain paragraphs | 74.33 µs | 74.56 µs | **+0.4%** | −1.2% to +1.9% | −0.3% to +1.3% |
| 1 plain paragraph | 1.779 µs | 1.784 µs | **+0.5%** (8 ns) | −1.6% to +2.4% | −1.0% to +1.4% |
| 40 paragraphs with inline paint | 74.21 µs | 76.50 µs | +2.6% | +0.7% to +4.8% | +1.7% to +4.0% |

- **Plain paragraphs** pass the 3% limit in both rows.
- **Paragraphs with inline paint cost 2.6% more.** This is a measured cost of new work: the base does not draw inline boxes at all. The limit does not apply to this row.
- **Before the iOS fix** (29 pairs), the plain rows were +4.2% and +6.8%. Every decoded box carried two arrays, and every label was asked to apply inline paint, also when it had none. Now a decoded box holds plain values only, and a label without inline paint keeps no inline state.
- **Earlier difference:** A trial build close to this fix measured +2.5% with 40 paragraphs and +3.0% with one, in 14 rounds. The cause of that difference is unknown. It was larger than noise alone: in the control below, medians of 14 consecutive base-against-base rounds stayed between −1.5% and +1.1% in the two plain rows. The final code does not show it.

Control for the same setup: 40 rounds against `577e8031b`, median of the paired differences, middle half in brackets.

| Control against the base | 40 plain paragraphs | 1 plain paragraph | 40 with inline paint |
|---|---|---|---|
| Second build of the base | +0.4% (−1.0% to +1.6%) | −0.6%, −10 ns (−2.5% to +1.8%) | −0.1% (−1.4% to +1.9%) |
| Base plus only the new `inlinePaint` property | +0.2% (−0.9% to +1.4%) | +0.9%, +16 ns (−1.7% to +2.7%) | +0.6% (−0.7% to +1.9%) |

Android, `7195edf0e` against `577e8031b`, 48 pairs, all counted.

| Android, one commit | Change |
|---|---|
| 40 plain paragraphs | **+1.1%** |
| 1 plain paragraph | **0.0%** |

- **Excluded tries:** one with 40 commits per run, made under load (+4.6% and +0.2%), and one without numbers, because the device lease ended.
- **Timed:** the core change, writing the batch, the JNI call from Rust to Kotlin, and Kotlin applying the batch.
- **Not timed:** the outer call from Kotlin to Rust, JS and JSI, and Android's own measure, layout and draw. The rows are background changes, so the core does no layout and measures no text in them.

**To rerun before merge:** the iOS and Android numbers above are from before the text direction and ellipsis fixes. The layout rows (`boxes/relayout`, `plain/relayout`) have no result yet.

### Text direction and the ellipsis
- **Direction:** each part of a paragraph is measured and drawn in its own direction (UAX #9 levels). The core finds the levels once per paragraph, and the base direction is the CSS `direction` of the block. An earlier version of this PR drew "LTR" for "RTL" in a Hebrew line on Android.
- **Space after a Hebrew word:** it is now a piece of its own. Core Text drew it outside the piece, so the gap before a pill was lost.
- **Ellipsis:** a cut line is measured with the "…" glyph that is drawn. UIKit measures it through the new callback, so no text and no CSS value can be taken for it.
- **Cut end:** Chromium 159.0.8154.6 leaves the text in place and cuts it at the end of the line. A Hebrew piece in a left-to-right line, or a Latin piece in a right-to-left line, so loses its first letters. We do the same.
- **Continued pill:** a pill that continues on the next line starts at the edge of the line, also when a nested pill begins that line. It started after the padding and margin of the nested pill before.
- **Renamed test:** `a_prefix_cut_is_the_longest_that_fits_and_takes_few_measurements` is now `a_cut_keeps_the_longest_part_that_fits_and_takes_few_measurements`. The cut can now keep the end of a piece as well as its start, and the test checks both with the same limits on the number of measurements.

### Known issues, not from this PR
On Android, a plain left-to-right line that starts with Hebrew is drawn in right-to-left order: "אבגדה WWWW 888" shows "WWWW 888 אבגדה". `Canvas.drawText` takes the direction from the first strong letter, not from CSS. Seen on API 29 and 34. The base `577e8031b` draws the same wrong order. The right-to-left font PR for #488 owns the fix and the test for this line. `mixedLinesWithoutAPill` here covers the two kinds of line that are right today.

On iOS, the `app-inline` screen loses the word "break". The base `577e8031b` loses it too. Tracked in #514.

### Verification
- Passed on `91f5d09d7`: repository rules, `check-native-api` (314 entries), `check-swift-api` (214 symbols), `check-legacy-names`.
- Passed on `ab3423670`: bake-core 631, bake-text 67, bake-abi 27, bake-host-gpui 453, Swift 414, Android `BakeInlineTextOrderTest` 10 (API 29 and 34). None failed.
- Red on `7195edf0e`, the code before the direction fixes:
  - `the_order_follows_the_css_direction_of_the_paragraph`: the space after the Hebrew word is on its wrong side, "RTL 120שלום " instead of "RTL 120 שלום".
  - GPUI `inline_boxes_and_multi_family_fallback…`: 2 pieces instead of 3, and "RTL" has the wrong direction.
  - The two Android font tests: the words are in the wrong order.
  - `testInlineEllipsisIsMeasuredAsTheGlyphThatIsDrawn`: the "…" is measured too wide (16.95 instead of 16), so "pill" loses a letter.
  - `testRightToLeftPiecesDrawInsideTheirOwnFrames`: a glyph is 3.6 points left of its piece.
- Red on `5db213e83` with one production line broken at a time (six edits, all undone): the tests for the ellipsis width, its callback, the cut at a direction change, the trailing space, the direction of each piece, and the width of stacked fractions.
- **Not covered:** iOS at 2x, because the Mac has no 2x simulator. iOS was checked at 3x.
- Red on `e03aa79ba`, the tests without the fix for the continued pill: 5 of the 7 tests in `continued_boxes.rs`. The outer pill starts at 4, 7, 8, 8 and 12 instead of 0. The other two were right before.
- **Tested commit:** `ab3423670`. `918d40ead` on top changes only comments in a test file.
- Images of `app-inline` and `app-inline-borders` on `ab3423670`, iOS 3x and Android 2x and 2.625x, compared with Chromium by eye: no box position differs in `app-inline-borders`, and the Hebrew row is right. Known differences: dashes (#515), the colors of nested faded text (#446), and the word "break" (#514).
- **To fill in before publishing:** the bench on `ab3423670`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
