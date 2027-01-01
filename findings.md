# Review of #1716, head 7e4a498a94e7, parent feca7cae5e1f

**Verdict: blocked.** 466 points that the parent paints or hits as Chromium does are wrong at the head. 115 more changed their value, but there the head is right for the boxes the core has (section 2). Values stand as Chromium 159.0.8154.6 / parent / head.

2,400 random pages, 13,805 steps, 1,987,920 points (72 per step, hit test and shown colour), seed 20270101. Without steps in an active touch: right on both 1,902,852, wrong -> right 4,163, **right -> wrong 581**, wrong on both 26,036. In an active touch another 10 changed to wrong; they are not judged, because Chromium gets no press there. Wrong control: the values of another page differ at 585,438 points.

## 1. Right -> wrong, by cause

| Cause | Points | Pages | What happens |
| --- | --- | --- | --- |
| **Z** | 149 | 12 | `z-index` of a static block box counts once the box is lifted. CSS ignores it there |
| **F** | 101 | 4 | A flex item that is a stacking context only by `z-index` stays in its wrapper, another box rises over it |
| **S** | 94 | 4 | A later box stays in a wrapper with a state rule, transition or variable, an earlier one rises over it |
| **D** | 76 | 5 | A direct setter ends or starts a layer, the order does not follow |
| **C** | 46 | 4 | As S, the wrapper of the later box clips or scrolls |
| layout | 115 | 4 | The layout differs from Chromium already, see section 2 |

**P**, a sixth cause, was found by hand. The table has no row of its own for it: pages with such a rule (575, 591, 967, 1639, 1746) are counted under another cause there. **Without any wrapper**, a box that is translucent at rest and opaque when hovered stays above its later sibling during the hover.

Smallest inputs. `w` is `width:140px`, `box` is `width:100px;height:60px`, `later` is `box` with `margin-top:-50px`. `body{margin:0}`. All differ at 12 of the 72 points, from `start` on if no step is named. The value is the number of the top box at (37.5, 54.5), counted from 0 in the order written here.

| Cause | Input | Step | Value |
| --- | --- | --- | --- |
| Z | 0 `w; background` > 1 `box; opacity:.98; z-index:-1` | | shown 1 / 1 / 0 |
| Z | 0 `w` > 1 `box; opacity:.98; z-index:2`. Then 2 `later; position:relative; z-index:1` | | 2 / 2 / 1 |
| F | 0 `w; display:flex; flex-direction:column` > 1 `box; z-index:2`, 2 `later; transform:translate(5px,-3px)` | | 1 / 1 / 2 |
| S | 0 `w` > 1 `box; opacity:.98`. Then 2 `later`, `:hover{opacity:.97}` > 3 `box; opacity:.98` | | 3 / 3 / 1 |
| S | the same, 2 has `transition:opacity 100ms linear` instead of the hover rule | | 3 / 3 / 1 |
| C | the same, 2 has `overflow:hidden` instead | | 3 / 3 / 1 |
| D | 0 `box; opacity:.98`. Then 1 `later` | direct opacity 1 on box 0 | hit 1 / 1 / 0; also shown after the next commit |
| D | 0 `w` > 1 `box; opacity:.98`. Then 2 `later` | direct opacity 1 on box 1 | 2 / 2 / 1; stays after the next commit |
| D | as above | direct transform 3px on box 2 | shown 2 / 2 / 1; right again after the next commit |
| P | 0 `box; opacity:.98`, `:hover{opacity:1}`. Then 1 `later` | hover box 0 | 1 / 1 / 0; right again after the hover |

These are `job/probe/hand.json`, all points in `results/hand.txt`. All 581 points with page, step, place and values: `results/bad.json`.

Causes in the code (head):
- **Z**: `css_bridge/merge.rs:400` stores `z_index` for static boxes too. `find_target` and `stack_key` in `paint_order.rs` read it.
- **F**: `style_lifts` leaves `z-index` of a flex or grid item out, but `stack_key` and `establishes_stacking_context` know it.
- **S, C**: `keeps_resting_child` and the clip stop hold the later box. Nothing asks whether an earlier box may then still rise.
- **D, P**: `stack_key` has `|| lifts_at_rest`, so a box that is no layer now is still ordered as one.

## 2. The 115 points that could not be judged

Judged now with a separate model of CSS 2.2 Appendix E (`job/probe/order.mjs`) over the core's own boxes. It knows nothing of the engine. With Chromium's own boxes the model gives Chromium's value at all but 8,896 of 1,987,920 points (0.45 %), and none of those is on a step with one of the 115.

| | Points |
| --- | --- |
| Head right for its own boxes | **115** |
| Head wrong for its own boxes | 0 |
| Still not decided | 0 |

The parent is wrong for its own boxes at all 115: two errors had made up for each other. Pages 536, 1175, 1312, 2061. The same test says the head is wrong for its own boxes at all other 466.

## 3. Wrong changes: 20 of 41 are noticed

Tests used: `bake-css --lib` for its file, `bake-core --lib` and 12 test programs (named in `mutants.mjs`). `results/mutants.txt` has every row. These 21 live. The pages are in `job/probe/kill.json`, value as hit/shown in Chromium at (37.5, 54.5).

**Not run yet:** whether each page really notices its change. The run was stopped while it waited.

| Change that lives | Page to add | Chromium |
| --- | --- | --- |
| a new view waits for the touch too | 0: `display:none` ends while the box is pressed | 1/1 from then on |
| `focus-within` is no interaction | 1: focus a child, new class, focus ends | 1/1 focused, 2/2 after |
| the pressed chain is not reset | 2: pressed look, new class while pressed | 1/1 pressed, 2/2 after |
| a waiting box is not asked again | 3: translucent at rest while pressed | 1/1, also after the press |
| generated boxes ask as elements | 6: `:hover::before{opacity:.98}` | 1/2 hovered, 2/2 after |
| generated boxes take the shown look | 7: `::before` translucent, opaque when hovered | 1/2 at rest, 2/2 hovered |
| a lifted box does not hold its own | 8: a translucent box in a lifted one | 1/1 |
| transform transitions do not hold | 9: wrapper with `transition:transform` | 1/1 |
| animations do not hold | 10: wrapper with an animation | 1/1 |
| `rest_changed` always false | 11: a fade that ends translucent | 1/1 after the fade down, 2/2 after the fade up |
| the ticks ask no commit | 11 | as above |
| `rest_changed` does not note the wait | 12: that fade ends while pressed | 1/1 |
| only the pressed box itself waits | 13: the finger is on a child | 1/1 after the class |
| inline transform is not read | 14: `style="transform:translate(1px,0)"` | 1/1 |
| backdrop blur prop is not read | 15: `style="backdrop-filter:blur(1px)"` | 1/1 |
| `stack_key` without `lifts_at_rest` | 16: `backdrop-filter` of a class | 1/1 |
| `holds_movers` does not go deeper | 17: two wrappers, direct opacity on the outer one | 2/2 |
| direct opacity commits for a static layer | 18: direct opacity 1, then .98. Only the calls tell | 2/2, then 1/1 |
| clip, position and display are no layer | 19, 20: `:hover{overflow:hidden}`, `:hover{position:relative}` | 19 hovered -1/-1, else 1/1; 20 always 1/1 |
| `:nth-child(... of ...)` is not searched | 21: `:nth-child(1 of :hover)` | 1/1 hovered, 2/2 after |
| an open layer lifts | none: these pages have no popover. Needs its own test | not measured |

## 4. Fade: instructions per tick

A CSS fade of an outer box, two plain wrappers around each translucent box inside (`fade-layer`) or wrappers with a pressed look (`fade-kept`).

| Boxes inside | Parent | Head, `fade-layer` | Head, `fade-kept` | Copy with the repair, `fade-layer` |
| --- | --- | --- | --- | --- |
| 10 | 1,720 | 3,370 | 3,150 | 1,740 |
| 50 | 1,750 | 9,840 | 8,670 | 1,780 |
| 250 | 1,740 | 42,090 | 36,250 | 1,720 to 2,380 |
| 1,000 | 1,580 to 2,140 | 162,800 | 139,900 | 200 to 8,000 |

The head grows by about 160 instructions per box: `holds_movers` walks the tree below in every tick (`doc/animation.rs`). The repair asks once per commit and keeps the answer, because a tick without a commit moves no view. It meets both conditions: no walk per tick, no growth up to 250 boxes. At 1,000 single runs scatter too much for an exact number (one measured value is the difference of two programs with a large setup).

## 5. Reading rules, resolver only

Parent, head, head, parent. The bar is 3 %.

| Sheet | 100 rules | 1,000 rules | 10,000 rules |
| --- | --- | --- | --- |
| plain | +2.16 % | +1.70 % | +2.11 % |
| mixed | +2.47 % | +2.03 % | +2.77 % |
| `:hover{opacity}` only | +2.58 % | **+4.33 %** | +4.78 % |
| `opacity` in each rule | +2.68 % | +2.90 % | +3.38 % |
| variables and hover | -0.93 % | **+3.89 %** | +3.86 % |

`landing.css` **+2.29 %** (spread 0.92 %), the shadcn example +1.50 %. Spread of the others at most 0.55 %. So `landing.css` and all sheets of 100 rules are under the bar. Two of five sheets of 1,000 rules are over it. The first run gave +3.89 % for 10,000 hover rules, this one +4.78 %: same source, another build, so a difference below about 1 % between builds says little.

## 6. More calls, one by one

WRAPPER holds BOX (`opacity:.5`), both static, at 7,0. Ends of commits are in the sums of the first report, not in these lists. Complete: `results/list-*.txt`.

| Case | Calls at the head | New? | Needed? |
| --- | --- | --- | --- |
| inline opacity of WRAPPER on (4 -> 10 is on and off) | SetFrame WRAPPER 7,0,233,60 | new | **No. Same value again: defect** |
| | SetFrame BOX 0,0,100,60 | new | Yes, its parent changes. **With the wrapper at 0,0 it is the same value again: defect** |
| | InsertChild BOX into WRAPPER | new | Yes, or BOX would not fade with it |
| | InsertChild WRAPPER | at the parent too | Yes |
| inline opacity off | the same four, BOX back to the root | the same | the same |
| transform class twice on and off (16 -> 28) | per step the same three new calls. SetVisual, SetTransform, InsertChild WRAPPER are at the parent too | 3 of 6 | the same |
| box with a transition, fade down (1 -> 3) | SetFrame BOX 7,0,100,60 | new | Yes at 7,0. **Same value at 0,0: defect** |
| | InsertChild BOX into the root | new | Yes, if the box is to rise after the fade. The parent never orders it |
| fade up (2 -> 3) | SetFrame BOX 0,0,100,60 | new | Yes at 7,0. **Same value at 0,0: defect** |
| | InsertChild BOX into WRAPPER | at the parent too | Yes |
| native view, 2 panes (2 -> 3 children) | InsertChild BOX into NATIVE, index 2, instead of into pane 0 | same number of calls | **No.** A native view places its children by number. The box should stop at the pane |

A plain wrapper with a plain child gets the useless SetFrame too (4 -> 6 for opacity on and off).

On the random pages, setters that send the value the view already has: SetFrame 52 at the parent, 61 at the head; SetVisual 12 and 12. So part of this is old: a `relative` box at 0,0 does it at the parent as well. The cause is `previous != lifted` in `sync_lifted_frame`: it sends a frame whenever the host changes, without looking at the last one sent. Whether UIKit and Android keep the frame of a view that only changes its parent was not checked.

## 7. Repair

`job/probe/fix.mjs` changes a copy of the head. It is an experiment: it plans all lifts again in every commit, so the time of a commit says nothing.

**Measured, version 1.** Three rules: `z-index` counts on a static box only as a flex or grid item; such an item is a stacking context; a static box rises only if this keeps its order to every box that stays behind. A box whose layer a state rule can change does not rise at all.

| | Head | Version 1 |
| --- | --- | --- |
| Right -> wrong, and wrong for the own boxes | 466 | 434, on 16 other or remaining pages |
| of the 466 points above, now right | | 429 |
| Right -> wrong, but right for the own boxes | 115 | 167 |
| Wrong -> right | 4,163 | 6,451 |
| The ten smallest inputs | all wrong | all right |

So version 1 is **not** enough. On 15 of the 16 pages a static block with `z-index` is left: `establishes_stacking_context` and the hit test (`events.rs:344`) still read it, and the old errors no longer cancel out. The 16th (#1746) is an earlier flex item with a higher `z-index`, which the order rule did not ask for.

**Version 2, in the file now, not compiled and not measured:** sets `z-index` to 0 where it has no effect, asks for both directions, and sends no frame that equals the last one. That it reaches 0 is a guess.

Cost that version 1 shows, and that somebody has to decide:
- A direct setter that makes a static box a layer, or ends one, needs one commit. First tick: opacity 1 -> 2 calls, transform 1 -> 3. Later ticks stay at 1. The issue asks for 1 and 1. Zero right -> wrong in D and this line exclude each other.
- A box like `opacity-70 hover:opacity-100` no longer rises out of a wrapper at rest. That is as at the parent, not as in Chromium.
- A box that gets a state rule later can bring earlier boxes back into their wrappers. How many calls that costs in an app was not measured.

Tests of `bake-core` on version 1: 1,758 pass, 18 fail. 6 are in `tests/paint_order.rs`; some of them demand the behaviour that this repair changes. Most of the other 12 count work or calls, which the full planning raises. They were not looked at one by one.

Guess, not measured, for the rules cost: note only a flag and the position of the selector while reading, and build the lists at the first question, as `layer_keys` does already.

## 8. Not run

iOS, Android devices, Gradle: nothing. Kotlin and Swift were only read. The pages of section 3 against the 21 changes, and version 2 of the repair, wait for a place.
