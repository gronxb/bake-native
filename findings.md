# Review of #1733, head a95b7972a0b1, parent 92b7b56feecc

**Verdict: blocked.** Values that were right at the parent are wrong at the head, also where every box is at Chromium's place. One cause: `offset_from` in `native/rust/crates/bake-core/src/doc/layout_queries/offsets.rs` (head, lines 62 to 94) stops at the first box out of the flow and takes `offsetParent` for the box that the layout placed it from. Often it is another one. A repair on a copy leaves 0 such values (section 3).

Three values always stand as Chromium 159.0.8154.6 / parent / head. Numbers are all window modes together, if nothing else is said; the Modal window makes no difference (each case is there once without and once with it).

## 1. The 122 values, by cause

1,874,088 values of 15,328 screens (7,664 pages, each without and with a Modal window; own seeds 17330101, 17330102, 17330103, and 126 hand-made Modal pages). Head: 122 right -> wrong, 20,461 wrong -> right, 306,632 wrong on both. Rectangles and page boxes that differ between parent and head: 0.

| Cause | Values | Elements | Right with the repair |
| --- | --- | --- | --- |
| **A** A paragraph placed a `position: fixed` text, `offsetParent` is null. The head takes the corner of the page's box off, although it counts from the window. | 12 | 5 | 12 |
| **B** A box out of the flow in a `display: contents` that has a position, transform or filter. The layout placed it from that box, the head takes the border of `offsetParent` off. | 18 | 6 | 18 |
| **C** As A, but the paragraph, or a box around it, is out of the flow itself. The way breaks there, and all that is outside is missing. | 28 | 12 | 28 |
| **D** A box in the flow in a `display: contents; position: fixed`. The way breaks at the contents box. (page-2716 l1) | 2 | 1 | 2 |
| **E** A fixed box under an `html` with a `backdrop-filter`: the layout places it from `html`, `offsetParent` is null, the head leaves the place of `html` out. (page-2826 t0) | 2 | 1 | 2 |
| **F** Two errors that had made up for each other: the head fits the core's own boxes, the parent does not | 46 | 23 | 0 |
| **D, hidden** The head is wrong as in D, and the layout has the box elsewhere too (page-1061 i5, t6, t7; page-2211 t12) | 8 | 4 | 0 |
| **Not decided** (page-2589 i8, page-971 t17, page-986 t3) | 6 | 3 | 0 |
| **Sum** | **122** | **55** | **62** |

The author's explanation (the layout has the box, or one around it, elsewhere, so two errors had made up for each other) is proved for 46. It is wrong for the 62 of A to E. For the 8 it is only half of the truth: the repaired copy fits the core's own boxes there and the head does not. The 6 are on pages that scroll or have filters and transforms, which my test leaves out.

The test: does the value fit the core's own boxes, that is the own rectangle less the corner and the border of its holder?

Correction of my first messages: C has 28 values, not 30. page-1437 t14 has the shape but is one of the 46. The 26 values named first were for one window mode.

**Smaller pages aimed at these causes** (776 hand-made, 4,000 random with seed 17330777; 469,944 values): 1,798 right -> wrong, of them 950 with every box at Chromium's place. By shape of the page: A 298, A with an `offsetParent` 6, B 236, C 1,258. So C is the most frequent one by far, and needs nothing unusual:

| Shape | Input (`html,body,#root{height:100%} body{margin:0}`, all `box-sizing:border-box`) | offsetLeft | offsetTop |
| --- | --- | --- | --- |
| C `M-plain-rel-abs-none-auto` t | View `width:200px;height:60px;margin:20px 0 0 30px;position:relative` > Text `display:block;width:120px;height:20px;font-size:10px;line-height:10px;position:absolute;left:40px;top:6px` > Text `position:fixed` "abc" | 70 / 70 / 40 | 26 / 26 / 6 |
| A `M-rootRel-static-flow-none-auto` t | `#root{height:200px;margin:12px 0 0 15px;position:relative}` > View `width:200px;height:60px;margin:20px 0 0 30px` > Text (as above, in the flow) > Text `position:fixed` "abc" | 45 / 45 / 30 | 32 / 32 / 20 |
| B `C-border-relative-abs` b | View `margin:11px 0 0 13px;width:150px;height:90px;position:relative;border:solid red;border-width:1px 7px 4px 4px` > View `display:contents;position:relative` > View `width:30px;height:20px;position:absolute;left:20px;top:18px` | 20 / 20 / 16 | 18 / 18 / 17 |

In all three every rectangle is as in Chromium.

**The shape as the author names it** (fixed text in a paragraph in the flow, inside an absolute box) is right on a plain page and wrong as soon as something outside the absolute box counts. Absolute box `left:30px;top:20px;width:200px;height:60px`, Text in the flow, fixed Text "abc":

| Page | Id | offsetLeft | offsetTop |
| --- | --- | --- | --- |
| `#root` without a position or margin | `M-plain-abs-flow-none-auto` | 30 / 30 / 30 | 20 / 20 / 20 |
| `#root{height:200px;margin:12px 0 0 15px;position:relative}` | `M-rootRel-abs-flow-none-auto` | 45 / 45 / 30 | 32 / 32 / 20 |
| the same on `body` | `M-bodyRel-abs-flow-none-auto` | 45 / 45 / 30 | 32 / 32 / 20 |

So a test on a plain page would not see it. The pages are in `w/mini.json`.

## 2. The 4 values where every rectangle is as in Chromium

They are ONE element: page-2642 v3, offsetLeft 20 / 20 / 16 and offsetTop 18 / 18 / 17, without and with a Modal window. Cause B. `C-border-relative-abs` above is the small form. The whole page, to build it again in a window of 320 x 480 (`t` is the text, `run` a text node). `build()` in `job/probe/rv1733.rs` makes the core's document from this JSON, `w/chromium.mjs` the one in Chromium:

```json
{"id": "page-2642", "page": "html,body,#root{box-sizing:border-box} #root{display:flex;flex-direction:column} html{margin:0;min-height:100%;} body{margin:0px 2px 10px 1px;border:solid red;border-width:4px 5px 3px 1px;} #root{margin:0;padding:6px 2px 9px 4px;height:100%;backdrop-filter:blur(2px);}", "kind": "page", "nodes": [{"n": "v0", "p": "root", "s": "width:10px;height:124px;;box-sizing:border-box;flex-shrink:0", "tag": "view"}, {"n": "v1", "p": "v0", "s": "width:25px;height:102px;border:solid red;border-width:1px 7px 4px 4px;position:relative;;box-sizing:border-box;flex-shrink:0", "tag": "view"}, {"n": "v2", "p": "v1", "s": "width:151px;height:37px;padding:6px 0px 3px 2px;position:sticky;top:5px;display:contents;;box-sizing:border-box;flex-shrink:0", "tag": "view"}, {"n": "v3", "p": "v2", "s": "width:166px;height:108px;border:solid red;border-width:4px 7px 4px 4px;position:absolute;left:20px;top:18px;direction:rtl;flex-direction:row;;box-sizing:border-box;flex-shrink:0", "tag": "view"}, {"n": "l4", "p": "v3", "s": "position:static;overflow:auto;width:188px;height:49px;;box-sizing:border-box;flex-shrink:0", "tag": "list", "rows": 3, "ih": 40}, {"n": "v5", "p": "l4", "s": "height:40px;position:relative;;box-sizing:border-box;flex-shrink:0", "tag": "view"}, {"n": "v6", "p": "l4", "s": "height:40px;;box-sizing:border-box;flex-shrink:0", "tag": "view"}, {"n": "v7", "p": "l4", "s": "height:40px;;box-sizing:border-box;flex-shrink:0", "tag": "view"}, {"n": "m8", "p": "v7", "s": "position:fixed;inset:0;width:100%;height:100%;border:solid red;border-width:2px 7px 1px 0px;padding:7px 7px 3px 1px;;box-sizing:border-box;flex-shrink:0", "tag": "modal"}, {"n": "v9", "p": "v2", "s": "width:136px;height:93px;margin:7px -3px 5px 11px;position:relative;left:31px;top:25px;backdrop-filter:blur(3px);display:contents;;box-sizing:border-box;flex-shrink:0", "tag": "view"}, {"n": "m10", "p": "v9", "s": "position:fixed;inset:0;width:100%;height:100%;border:solid red;border-width:0px 2px 0px 3px;margin:13px 7px -1px 2px;;box-sizing:border-box;flex-shrink:0", "tag": "modal"}, {"n": "t11", "p": "m10", "s": "display:block;font-size:10px;line-height:12px;width:236px;border:solid red;border-width:2px 7px 0px 6px;position:absolute;left:4px;top:21px;;box-sizing:border-box;flex-shrink:0", "tag": "text"}, {"n": "#12", "p": "t11", "s": "", "tag": "run", "t": "ab abcdefgh abcdefgh abc abcdefg "}, {"n": "t13", "p": "t11", "s": "display:inline;width:60px;height:24px;;box-sizing:border-box;flex-shrink:0", "tag": "text"}, {"n": "#14", "p": "t13", "s": "", "tag": "run", "t": "abc "}, {"n": "t15", "p": "t13", "s": "display:inline;;box-sizing:border-box;flex-shrink:0", "tag": "text", "t": "abcdefgh"}, {"n": "t16", "p": "t13", "s": "display:inline-flex;width:59px;border:solid red;border-width:5px 4px 1px 0px;;box-sizing:border-box;flex-shrink:0", "tag": "text", "t": "abcd"}, {"n": "t17", "p": "t13", "s": "display:inline-block;border:solid red;border-width:7px 6px 2px 5px;;box-sizing:border-box;flex-shrink:0", "tag": "text", "t": "abcdef"}, {"n": "#18", "p": "t13", "s": "", "tag": "run", "t": " ab a"}, {"n": "t19", "p": "t11", "s": "position:relative;;box-sizing:border-box;flex-shrink:0", "tag": "text", "t": "abcdef ab abcdefg abcdef abcdefgh"}, {"n": "#20", "p": "t11", "s": "", "tag": "run", "t": " abcdef "}, {"n": "t21", "p": "t11", "s": "display:inline-block;width:48px;height:12px;padding:6px 9px 4px 5px;;box-sizing:border-box;flex-shrink:0", "tag": "text", "t": "abcdef ab abcdefg ab a"}], "scroll": [["l4", 0, 14], ["root", 0, 17]], "dpr": 1, "inlineText": 1}
```

Another 4 values (page-1473 t4, cause A: 20 / 20 / 5 and 32 / 32 / 12, each twice) have the right rectangle of their own, but a box around has another size.

## 3. The repair: measured, not a guess

**Yes: one change solves A, B, C and E in full, and the one plain case of D. It is not free of right -> wrong for D: 20 new values (12 and 8), see below.** `offset_from` goes on from the box that the layout really placed `cur` from, until it meets `end`. That is what `layout_holder` of the parent commit did, with one difference for #1733: for a fixed box the search ends at every Modal, not only at one with its own window. The corner to take off depends on `end`: nothing for the window, the page's box for the root. The code is in `job/probe/fix.rs.txt` and `fix2.rs.txt` (an experiment of the review: take the idea, write it properly).

| Same pages | Right -> wrong, to the parent | of them with the own rectangle right | Wrong -> right, to the parent |
| --- | --- | --- | --- |
| 15,328 screens, head | 122 | 8 | 20,461 |
| 15,328 screens, repaired copy | 72 | **0** | 20,343 |
| Small and aimed, head | 1,798 | 1,544 | 8,104 |
| Small and aimed, repaired copy | 10 | **0** | 7,464 |

- The copy passes all tests of bake-core (1,766, 1 ignored) and all of `native_doc_tests` (34) with the 38 table pages. Calls and work for spans are as at the head. The sequences of changes show the same 66 old differences.
- The 72 are the 60 of F, hidden D and not decided, and 12 that only the copy has wrong (page-2292 l1; rnd-2230 l8, v9 to v12). The 10 are 2 that the head has too (aim-469 v3) and 8 that only the copy has (aim-2501 v2; aim-2757 t3, t4, t5). All 20 new ones are in the flow in a `display: contents` that is out of the flow, were right at the parent, and have the box itself elsewhere than in Chromium. Six of these ten elements fit the core's own boxes; the other four (v9 to v12) are rows of a list, where my test does not decide.
- **Cost, to decide on:** against the head, the copy makes 1,038 values wrong again (222 and 816) and 2,118 right (154 and 1,964). In all 1,038 the box itself is not at Chromium's place, and none was right at the parent and is at its place. Example: a fixed box in a `display: contents` with a transform. The layout places it from that box, which is wrong; the head gives the inset and so Chromium's number, the copy gives the place where the box really is. I expect most of these to become right once the layout ignores such boxes (section 6); that is a guess, not measured.

## 4. Wrong changes and missing tests

33 wrong changes, one at a time, with the unit tests of `offsets.rs` and the Chromium table: **30 are noticed, 3 are not.** With no change all pass. All that the issue names are noticed: the search does not stop at a Modal (both places), the holder of a fixed box ignored, `display: contents` not skipped, page offset left out, border of `#root` taken wrongly.

| Not noticed | Test to add (values of Chromium) |
| --- | --- |
| The first piece of a parent that is a piece itself is not taken off | `X-16`: Text `display:block;width:120px;font-size:20px;line-height:20px` > Text "abcdef", Text `position:relative` > Text "abc ", Text "abcdefgh". Offsets in the relative one: 0,0 and -72,20 |
| `page_boxes` does not skip a `display: contents` | `X-9-root` (the commit text leaves a positioned `#root` with `display: contents` out because Chromium differs; on this page the repaired copy equals Chromium, the head was not measured): `body{margin:8px 0 0 9px} #root{display:contents;position:relative;border:3px solid red}`. A 30 x 20 View in the flow: 9,8. An absolute one at left 7, top 6: 7,6 |
| The client size may be negative (`.max(0.)`) | No input found: a border box is never smaller than its borders here. Show one, or remove the two `max` |

The repaired copy gives these Chromium values. That the two pages notice the wrong changes was not run.

**Missing for the defects:** no test has a fixed text in a paragraph with a null `offsetParent` under a positioned page (A) or in an absolute paragraph (C), nor an absolute box in a positioned `display: contents` with a border around it (B), nor D or E. The three rows of section 1 are ready to copy. Wrong change 19 (the way goes on over a box out of the flow) is noticed, but it goes on to the parent in the document, so it does not show that stopping is wrong too.

Seen only by the Chromium table and by no unit test of bake-core: 3 to 9, 11, 13 to 16, 20 to 25, 27 to 32 (without the three above). Seen only by a unit test: the table of pieces is never dropped (18).

## 5. Calls, and what each was compared with

| | Parent | Head | Repaired copy |
| --- | --- | --- | --- |
| JavaScript -> Rust, one read | 1 | 1 | 1 |
| JavaScript -> Rust, all of 500 / 1,000 / 2,000 spans | 500 / 1,000 / 2,000 | same | same |
| Rust -> native, for all of them | 0 | 0 | 0 |
| Pieces read, all spans | 875,250 / 3,500,500 / 14,001,000 | 500 / 1,000 / 2,000 | same as head |
| Pieces read, second time | as the first | 0 | 0 |
| Work in a mount and 5 frames without a reader | 0 | 0 | 0 |
| Bytes for each paragraph state | | +8 | +8 |

- **Calls**: counted in `native_doc_tests` with the real Hermes runtime and core, and a counting test host. No device and no real host.
- **Values**: real core with the JavaScript rounding of the repository, against Chromium in a container, same pages and a font with the same widths.
- **Wrong control**: parent and head exchanged gives 20,461 right -> wrong (6,428 with every box right), so the comparison sees a fault.
- **No old values**: 1,600 pages, 22,400 changes (text, width, style, font scale, insert, remove, move, addresses used again 577,859 times), 526,464 reads against a document built new. 66 differences, the same at parent, head and copy: old faults of the partial layout, not of the table. With the table never dropped the check sees it.
- **Work**: counters in copies of the sources, not time.

## 6. Painted place and `display: contents` (not counted against #1733)

The layout does take a positioned `display: contents` for a box. In Chromium its position, insets, transform and filter do nothing: taken off, 0 of 33,269 elements change there. So they were taken off in the core too, and the rectangles compared again. Elements whose rectangle at the parent is not Chromium's (the second look comes from a build of the repaired copy; on the unchanged pages parent, head and copy have equal rectangles):

| | 15,328 screens | Small and aimed |
| --- | --- | --- |
| All that differ | 132,933 | 16,566 |
| From this cause alone (right without it) | 396 | 2,128 |
| From this cause and another one (changes, still wrong) | 6,941 | 3,986 |
| Not from this cause | 125,596 | 10,452 |
| of them: no such box on the page | 104,686 | 8,688 |

Of the 122 values of section 1: in 8 the own rectangle is right; in 4 it is wrong from this cause alone, in 22 from this and another one, in 12 from another one, and 76 are on pages without such a box.

So it is real, but not the main reason on random pages. 186 more elements are right now only because two errors make up for each other, and become wrong without it. In the 200 small pages for it, all 120 wrong rectangles without a window come from it alone. I did not look for the other causes. The work belongs to an issue of its own about the layout; From reading the code, B and D would be gone with it, and A, C and E would stay.

## 7. Acceptance of the issue

| Line | |
| --- | --- |
| Failing test first, `offsetTop` 8 | Met. Six fixed boxes without a window fail on the parent's product code, and 16 of 17 kinds of page |
| Rows in transform, filter, rows, padded div, with and without a window | Met, 38 of 38 pages pass |
| Tests notice the named wrong changes | Met |
| No right value becomes wrong where the box is at the right place | **Not met**: A, B, C |
| Spans in inline-flex, block, inline-block, no size | Met |
| A static List | Met. It does not fail on the parent, as the issue says |
| Work in proportion, no old value, nothing without a reader | Met. 8 bytes for each paragraph state are right; a nested text that is a paragraph of its own has 8 more |
| No more calls | Met |
| Focused tests, patch changeset | Met |

Tests at the head: bake-core with `url-ffi` 1,766 passed, 0 failed, 1 ignored; bake-abi 40 passed; bake-jsi 99 passed, 1 failed, 1 ignored. The failure is `hermes_10k_node_lifecycle_zero_leaks_and_runtime_builtins`, known on Linux (Hermes without Intl). `bake-jsi/build.rs` had a Linux branch added for the runs.

Only read: `page_style.rs` makes `styles` readable in the crate and changes no behaviour; the JavaScript files are unchanged. At the parent, 9 of the 10 unit tests of the head pass and `nothing_above_a_modal_counts` fails; `reading_every_span_goes_over_the_paragraph_once` could not be put on it, because it needs the new counter. The one kind of page that passes there is kind 0.

Not run: a real host or device, macOS, Windows, the small form of E, all tests of bake-abi and of bake-jsi with the repair (only `native_doc_tests`).

Runs on GitHub: `keep/review-1733-1` (tests, calls), `-2` (values, sequences, work), `-3` (wrong changes), `-4` (small and aimed), `-6` (repair, section 6). `-5` was cancelled from outside and counts for nothing. To run again: `NEXT.md`.

## 8. All rows, without a window (with one they are the same)

**The 31 values of A to E**

| Cause | Element | Member | Holder | Chromium / parent / head | Copy | Rectangle in Chromium | in the core |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C | span-1389 t5 | offsetLeft | - | 130 / 130 / 6 | 130 (right) | 130, 8, 190, 24 | 130, 8, 344, 12 |
| C | span-1389 t5 | offsetTop | - | 8 / 8 / 42 | 8 (right) | 130, 8, 190, 24 | 130, 8, 344, 12 |
| B | page-1461 v13 | offsetLeft | l9 | 3 / 3 / -2 | 3 (right) | 102.5, 3.5, 16, 107 | 106.5, -7.5, 16, 107 |
| B | page-1461 v13 | offsetTop | l9 | 1 / 1 / -2 | 1 (right) | 102.5, 3.5, 16, 107 | 106.5, -7.5, 16, 107 |
| A | page-1276 t4 | offsetLeft | - | 117 / 117 / 107 | 117 (right) | 117, 52, 31, 30 | 117, 57, 31, 10 |
| C | rnd-1697 t12 | offsetLeft | - | 34 / 34 / 22 | 34 (right) | 34, 175, 138, 12 | 34, 176, 72, 22 |
| A | page-267 t14 | offsetTop | - | 57 / 57 / 55 | 57 (right) | 28, 57, 68, 24 | 587, 57, 68, 24 |
| C | rnd-1190 t12 | offsetLeft | - | 79 / 79 / 25 | 79 (right) | 79, 54, 41, 21 | 173, 54, 41, 21 |
| C | rnd-1190 t12 | offsetTop | - | 54 / 54 / 24 | 54 (right) | 79, 54, 41, 21 | 173, 54, 41, 21 |
| B | page-285 t9 | offsetLeft | t0 | 5 / 5 / -2 | 5 (right) | 40, 51, 65, 12 | 40, 70, 65, 12 |
| B | page-329 t8 | offsetLeft | body | 13 / 13 / 0 | 13 (right) | 13.5, 13.8, 193.5, 91 | -37.5, 8.8, 193.5, 111 |
| B | page-329 t8 | offsetTop | body | 14 / 14 / 0 | 14 (right) | 13.5, 13.8, 193.5, 91 | -37.5, 8.8, 193.5, 111 |
| A | page-2308 t15 | offsetLeft | - | 71 / 71 / 62 | 71 (right) | 71, 83, 42, 12 | 71, 77, 42, 10 |
| C | page-2691 t14 | offsetTop | v0 | 34 / 34 / 28 | 34 (right) | 94.5, 99.2, 7.2, 24 | 239.3, 84.1, 6, 20 |
| C | rnd-866 t13 | offsetTop | - | 30 / 30 / 26 | 30 (right) | 156, 30, 24, 20 | 576, 30, 24, 20 |
| B | rnd-1257 t15 | offsetTop | m7 | 10 / 10 / 8 | 10 (right) | 42, 42, 264, 12 | 51.3, 10.3, 396, 36 |
| C | page-1867 t7 | offsetLeft | - | 67 / 67 / 56 | 67 (right) | 67, 27, 63, 12 | 67, 32, 108, 10 |
| C | page-2638 t13 | offsetLeft | - | 27 / 27 / 8 | 27 (right) | 27, 189, 46, 24 | 27, 146, 66, 10 |
| A | page-2656 t7 | offsetLeft | - | 21 / 21 / 5 | 21 (right) | 21.2, 33, 53, 12 | 21.2, 37.9, 53, 12 |
| C | span-720 t15 | offsetLeft | - | 90 / 90 / 83 | 90 (right) | 90, 43, 6, 12 | 90, 44, 6, 10 |
| C | rnd-2357 t18 | offsetLeft | - | 254 / 254 / 42 | 254 (right) | 254, 459, 90, 20 | 254, 532, 90, 10 |
| A | page-1473 t4 | offsetLeft | - | 20 / 20 / 5 | 20 (right) | 20, 32, 162, 20 | 20, 32, 162, 20 |
| A | page-1473 t4 | offsetTop | - | 32 / 32 / 12 | 32 (right) | 20, 32, 162, 20 | 20, 32, 162, 20 |
| B | page-840 t8 | offsetTop | m5 | 26 / 26 / 22 | 26 (right) | 63, 33, 214, 12 | 63, 33, 214, 24 |
| B | page-2642 v3 | offsetLeft | v1 | 20 / 20 / 16 | 20 (right) | 30, 29, 166, 108 | 30, 29, 166, 108 |
| B | page-2642 v3 | offsetTop | v1 | 18 / 18 / 17 | 18 (right) | 30, 29, 166, 108 | 30, 29, 166, 108 |
| C | span-1552 t6 | offsetTop | - | 20 / 20 / 32 | 20 (right) | 17, 20, 246, 20 | 2, 20, 252, 30 |
| C | page-2205 t11 | offsetLeft | - | 21 / 21 / 7 | 21 (right) | 21, 116, 54, 12 | 21, 129, 24, 34 |
| C | page-1534 t15 | offsetLeft | - | 24 / 24 / 3 | 24 (right) | 24, 47, 274, 30 | 24, 128, 144, 29 |
| D | page-2716 l1 | offsetTop | body | 28 / 28 / 16 | 28 (right) | 13, 28, 219, 72 | 3, 28, 219, 72 |
| E | page-2826 t0 | offsetLeft | - | 30 / 30 / 16 | 30 (right) | 30, 14, 141, 146 | 30, 14, 141, 68 |

**The 30 others**

| Element | Member | Holder | Chromium / parent / head | Copy | Rectangle in Chromium | in the core |
| --- | --- | --- | --- | --- | --- | --- |
| page-231 t1 | offsetTop | body | 10 / 10 / 8 | 8 | 16.9, 12.1, 129, 16 | 16.9, 10.1, 189.9, 54 |
| page-113 i4 | offsetLeft | #root | 35 / 35 / 5 | 5 | 61, 56.8, 40, 8 | 35, 65, 40, 8 |
| page-932 t1 | offsetTop | #root | 5 / 5 / 0 | 0 | 6, 10, 94, 157 | 6, 5, 71, 327 |
| page-1168 t6 | offsetLeft | #root | 25 / 25 / 13 | 13 | 37, 48, 67, 12 | 25, 68, 67, 12 |
| page-1061 i5 | offsetTop | #root | 68 / 68 / 66 | 61 | 65, 75, 19, 19 | 149, 68, 19, 19 |
| page-1061 t6 | offsetTop | #root | 87 / 87 / 85 | 80 | 24, 94, 137, 48 | 31, 87, 137, 76 |
| page-1061 t7 | offsetTop | #root | 87 / 87 / 85 | 80 | 107, 94, 54, 24 | 114, 87, 54, 24 |
| page-2589 i8 | offsetTop | body | 143 / 143 / 141 | 141 | 27, 145, 9, 7 | 27, 143, 9, 7 |
| page-1946 t5 | offsetLeft | #root | 30 / 30 / 6 | 6 | 30, 36, 198, 34 | 30, 47, 207, 36 |
| page-2774 v4 | offsetLeft | body | 56 / 56 / 45 | 45 | 67, 241, 16, 107 | 56, 105, 16, 107 |
| page-2394 t10 | offsetTop | #root | 92 / 92 / 80 | 80 | 30.5, 103.7, 102, 12 | 30.5, 91.7, 102, 12 |
| page-2845 v4 | offsetTop | #root | 208 / 208 / 203 | 203 | 15, 216, 14, 125 | 19, 208, 14, 125 |
| page-2951 v2 | offsetTop | #root | 70 / 70 / 46 | 46 | 38, 97, 61, 40 | 42, 70, 61, 40 |
| page-1020 t3 | offsetTop | body | 32 / 32 / 27 | 27 | 103, 37, 54, 30 | 103, 32, 54, 30 |
| page-1020 t5 | offsetTop | body | 37 / 37 / 32 | 32 | 126, 42, 39, 30 | 132, 37, 39, 30 |
| page-1687 i1 | offsetLeft | #root | 33 / 33 / 11 | 11 | 34.8, 19.8, 39.6, 10.8 | 33, 39, 33, 9 |
| page-2411 t9 | offsetLeft | #root | 37 / 37 / 19 | 19 | 56, 104, 187, 36 | 37, 114, 279, 107 |
| page-971 t17 | offsetTop | #root | 571 / 571 / 567 | 567 | 70.7, 549.4, 42, 12 | 34.7, 545.4, 40, 22 |
| page-1450 t6 | offsetTop | #root | 28 / 28 / 16 | 16 | 209, 41.8, 64, 49.9 | 200, 27.8, 197, 13.9 |
| page-1450 t17 | offsetTop | #root | 79 / 79 / 67 | 67 | 88.8, 92.8, 158.5, 9.9 | 127, 78.8, 156, 9.9 |
| page-1450 t18 | offsetTop | #root | 79 / 79 / 67 | 67 | 164.7, 92.8, 131.3, 21.9 | 129, 78.8, 166, 21.9 |
| page-1450 t19 | offsetTop | #root | 90 / 90 / 78 | 78 | 250, 104, 46, 24 | 249, 90, 46, 12 |
| page-1944 t2 | offsetLeft | #root | 42 / 42 / 20 | 20 | 65, 9, 36, 12 | 42, 13, 36, 12 |
| page-986 t3 | offsetLeft | #root | 47 / 47 / 10 | 10 | -6.4, 47.7, 276.1, 102.7 | -7.3, 6.7, 276.1, 167.8 |
| page-1338 v9 | offsetTop | #root | 112 / 112 / 94 | 94 | 41, 130, 133, 19 | 41, 112, 133, 19 |
| page-1338 t10 | offsetTop | #root | 112 / 112 / 94 | 94 | 41, 130, 230, 56 | 41, 112, 230, 120 |
| page-2211 t12 | offsetTop | t3 | 145 / 145 / 138 | 132 | 43.3, 157.5, 48, 30 | 47.5, 144.9, 60, 30 |
| page-1437 t12 | offsetLeft | #root | 9 / 9 / -1 | -1 | 19, 29, 284, 80 | 9, 208, 228, 350 |
| page-1437 t14 | offsetLeft | #root | 9 / 9 / -1 | -1 | 19, 29, 222, 20 | 9, 308, 48, 210 |
| page-1437 t22 | offsetLeft | #root | 9 / 9 / -1 | -1 | 19, 29, 162, 20 | 9, 568, 48, 90 |

The pages are in `w/<first word of the id>.json`, and `w/bad-run2-k.json` has each row with its page and way to the root.
