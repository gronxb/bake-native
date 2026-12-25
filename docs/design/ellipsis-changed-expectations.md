# "…" PR 1: changed expectations
Range: written for old side e9e8f7ee5, new side cf5c8ca34, and checked again for the head 00873b727 (with `main` at train 85): no other existing test has a changed expectation. Existing tests only; new tests are not listed.

## A. What is drawn
| Test | Old | New | Chromium 159 |
|---|---|---|---|
| Android BakeFontListTest.aSmallLineHeightKeepsTheLinesAndTheEllipsis, now ...AndTheThreeFullStopsOfTheFirstFont | the cut text ends in "…" | it ends in "..." | "... of Latin", rows L of clamp.txt, at 1, 2, 2.625 and 3 device px per px |

## A2. Visible change on iOS that no old test shows (found by 80dc in the pictures of `ios-mount`, 2026-12-25)
A paragraph with texts inside is placed at another height than before, also when all its parts have one font. Old: UILabel placed it (`hasStyledRuns`). New: the core's baseline, as for a text of one string.

**Measured against Chromium 159.0.8154.6 on 2026-12-25 (80dc): the new side is right.** New: 18 of 18 judged rows within 1 device px (0.33 px). Old: 8 of 18 rows are more than 0.5 px off, up to 3 px.
- Direction: at a line height of 20 and 21 px the old text stood too low, so it moves up. At 14 and 17 px it stood too high, so it moves down. In the four failing rows at 14 px the tops of the first line's letters were cut off on the old side; on the new side they are whole.
- Page: `test/text-line-height-page` `9334dd06fcf45e49cbc5236a07786a3a06f010e2`, `benchmarks/text-mount/picture`, `tall` and `short`, font Geist, scale 3, iPhone simulator. Old `e9e8f7ee587e59602d0bf48b8a908efce6f06a12`, new `9b9a88dde8dc0d9af58c536828a7427043e4762f`. The pictures are not of the head `00873b727`. After `9b9a88dde` this PR changed the iOS host only in the layout dump that tests read (`cf5c8ca34`), not in how a text is placed or drawn. The rest that differs in the core and the iOS host came with `main` (trains 70 to 85).
- The table has the largest distance of a first or last ink row, in device px (3 = 1 px; up to 1 passes). The Chromium side ran on the same Mac with `chromium.mjs`. The numbers in the page's README are from Windows and differ by 1 device px in some ink rows. Against those the new side passes everywhere too; on the old side 6 rows fail instead of 8.
- `wrapped` is the control: a text of one string, which this PR does not change.
- Not judged: `inherited-20`, which breaks at other words because of #1141. It is judged once after #1151 has landed.

| Row | Old | New |
|---|---:|---:|
| wrapped-20 (control) | 0 | 0 |
| pieces-15-20 | 1 | 0 |
| pieces-16-20 | 2 | 1 |
| one-font-20 | 1 | 0 |
| styles-15-20 | 2 | 1 |
| styles-16-20 | 1 | 1 |
| clamped-15-20 | 0 | 0 |
| clamped-16-20 | 1 | 1 |
| pieces-15-21 | 3 | 0 |
| wrapped-14 (control) | 0 | 0 |
| pieces-15-14 | 8 | 0 |
| pieces-16-14 | 9 | 1 |
| one-font-14 | 8 | 0 |
| styles-15-14 | 8 | 1 |
| clamped-15-14 | 0 | 0 |
| wrapped-17 (control) | 0 | 0 |
| pieces-15-17 | 3 | 0 |
| clamped-15-17 | 0 | 0 |

## B. What the core sends to the host. Chromium has no such number; on Android the picture must stay the same, on iOS see A2
| Test | Old | New | Why |
|---|---|---|---|
| placement_doc_tests a_text_or_color_change_with_equal_paint_items_makes_no_paint_call, row `p` | "two" -> "longer", no paint call | "two" -> "six", no paint call | a wider text moves the piece behind it. The old case is now the new test a_text_that_moves_the_pieces_behind_it_makes_one_paint_call: 1 paint call, 1 text call |
| placement_doc_tests a_pill_that_moves_or_is_repainted_makes_one_paint_call | without the pill 0 items; the pill comes back with 1 paint and 1 text call | 3 items; 1 paint call and 1 text call, as before | the host keeps the pieces. "No text call" was written from reading and was wrong: another class sends the runs again. First run at `1f3c11c5e1a42108795b5576fcdb728c22ad0308` |
| placement_doc_tests a_background_alone_sends_the_paint_and_then_every_run..., renamed a_background_sends_the_paint_alone_and_before_the_runs_of_another_text | paint, then the runs again; 0 items without a background | paint alone; 2 items | the host has the runs already |
| inline_text/tests anonymous_text_run_inherits_paragraph_font_family_and_synthesis | no text items | the items of runs 0 and 1 | every paragraph has its pieces |
| iOS BakeInlinePaintTests.testInlineBackgroundCanBeRemovedAndAddedWithoutATextChange | inlinePaint is nil without a background | no boxes, 2 pieces, the same 2 runs | the same |

## C. Only the form changed
| Test | Change |
|---|---|
| bake-abi the_inserted_ellipsis_has_a_callback_of_its_own | the callback also gets the sign |
| bake-core ellipsis_doc_tests | the same argument |
| iOS testTextCallbacksGetEachArgumentInItsOwnPlace | the same argument, compared with "…" |
| iOS testTheDumpGetsTheCountOfTheNodeThatHasTheText | also checks `coreLines` |
| Android BakeTextShapeTest, BakeRootGeometryLogicTest | also check `coreLines` |
| Android CommitAllocationDeviceTest | the page of a test is a value of `Page` on `main`; it gets the fields `paragraph` and `link`, so that a page can have a paragraph. `page(color)` is now `pageOf(page)`. The 0 B of the old rows stays |

## The measurement for A
Command: `node tests/e2e/parity5/clamp-sign-probe.mjs` at 3b78f4234 (keep/ellipsis-font). It starts Chromium with chromiumArgs(scale) of tests/e2e/parity5/web.ts and deviceScaleFactor, once for each of 1, 2, 2.625 and 3.
"off" is the number of values that differ from the nearest picture cut by hand, "next" that of the nearest picture that shows something else. The raw rows:
```
{"chromium":"159.0.8154.6","scale":1,"row":"L line-height 20px, -webkit-line-clamp: 2","lines":2,"sign":"... of Latin","kept":"HI 국규 12 국","after":" HI 국 34 HI 국규","off":0,"next":51}
{"chromium":"159.0.8154.6","scale":1,"row":"L line-height 60px, -webkit-line-clamp: 2","lines":2,"sign":"... of Latin","kept":"HI 국규 12 국","after":"","off":0,"next":309}
{"chromium":"159.0.8154.6","scale":2,"row":"L line-height 20px, -webkit-line-clamp: 2","lines":2,"sign":"... of Latin","kept":"HI 국규 12 국","after":" HI 국 34 HI 국규","off":0,"next":63}
{"chromium":"159.0.8154.6","scale":2,"row":"L line-height 60px, -webkit-line-clamp: 2","lines":2,"sign":"... of Latin","kept":"HI 국규 12 국","after":"","off":0,"next":999}
{"chromium":"159.0.8154.6","scale":2.625,"row":"L line-height 20px, -webkit-line-clamp: 2","lines":2,"sign":"... of Latin","kept":"HI 국규 12 국","after":" HI 국 34 HI 국규","off":0,"next":114}
{"chromium":"159.0.8154.6","scale":2.625,"row":"L line-height 60px, -webkit-line-clamp: 2","lines":2,"sign":"... of Latin","kept":"HI 국규 12 국","after":"","off":0,"next":1677}
{"chromium":"159.0.8154.6","scale":3,"row":"L line-height 20px, -webkit-line-clamp: 2","lines":2,"sign":"... of Latin","kept":"HI 국규 12 국","after":" HI 국 34 HI 국규","off":0,"next":189}
{"chromium":"159.0.8154.6","scale":3,"row":"L line-height 60px, -webkit-line-clamp: 2","lines":2,"sign":"... of Latin","kept":"HI 국규 12 국","after":"","off":0,"next":2079}
```
