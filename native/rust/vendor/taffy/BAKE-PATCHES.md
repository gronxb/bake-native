# Local patches on taffy 0.17.0

Numbers are stable across imports. The measurements below identify their original test versions.
Patch 12 remains removed. See [the vendor record](BAKE-VENDOR.md) for the current comparison.

## 1. Fit-content width of a single-line row flex container

`src/compute/flexbox.rs`, `determine_container_main_size`, the `AvailableSpace::Definite` arm.

**Bug.** A row flex container with an auto width that is sized against a definite available width
(a non-stretched item of a column flex container, an absolutely positioned box, a `justify-self`
aligned block, ...) takes the sum of its items' flex base sizes, i.e. its max-content width, even
when that is wider than the available space. CSS sizes it fit-content:
`min(max-content, max(min-content, available))`.

**Repro** (`oct-layout-taffy-eval/tests/taffy_followups.rs`, pure taffy, no oct code): a column
flex container 800 wide with `align-items: center` holding a row flex container with two text
items of 500px max-content each (10 words of 50px). Chrome: the row is 800 wide at x 0, both items
wrap to 400×20. taffy 0.16.0: the row is 1000 wide at x −100, items 500×10 (overflowing both sides).

**Fix.** For a single-line row container: `min(max-content, max(min-content, available))`.
- max-content: the container's intrinsic max-content size, computed by the existing
  `MinContent | MaxContent` arm, now factored out as `compute_intrinsic_main_size` (no behaviour
  change there). The flex bases were computed under a max-content constraint, so this equals the
  line length unless items have a definite flex basis (`flex: 1` items have basis 0; summing the
  bases would collapse the container to its padding).
- min-content: the sum of the items' min-content contributions (+ margins, gaps). The contribution
  (`fit_content_min_main_size`) is computed next to the automatic minimum size in step 9.2.3 and
  equals it for ordinary items; it is measured separately only for scroll containers and items with
  an explicit `min-width` (whose automatic minimum differs from their min-content contribution), and
  only when the container is fit-content (row, indefinite width, definite available width).

Multi-line and column containers are unchanged (an auto block size must never be clamped to the
available height).

**Verification.**
- Upstream test suite at the 0.16.0 commit (`cargo test --tests`, incl. the 6697 generated
  Chrome-fixture tests): pristine 190 + 161 + 6697 pass; patched: the same, all pass. Lib tests
  with oct's feature set (`std,taffy_tree,flexbox,grid,block_layout,content_size`): 190 pass.
- Chromium 159 diagnostics in `oct-layout/tests/cases/diagnostics.rs` (all match): available
  below min-content (row 120 wide in a 100 column, x −10), `flex-shrink: 0` items, scroll-container
  items, items with `min-width` below min-content, items with `flex: 1 1 0` and `flex: 1 1 100px`
  (row 400 wide, items 200; unpatched taffy: 0 and 200), gap + padding + border + margins, an
  absolutely positioned row, and a column container under a definite height (unchanged).
- oct-layout: 57/57 Swift cases; measure calls stay constant in depth (`tests/measure_calls.rs`).

### Upstream issue / PR draft

Upstream #1298 is this fix; drop this patch when a taffy release contains it (see `BAKE-VENDOR.md`
for the order relative to patch 6). The draft below is kept for reference.

> **Single-line row flex container ignores the available width when sized as fit-content**
>
> A `flex-direction: row` container with `width: auto`, laid out with a definite available width but
> no known width (for example as an `align-items: center` item of a column flex container), is sized
> to the sum of its items' flex base sizes, even when that exceeds the available width. Browsers size
> it fit-content (`min(max-content, max(min-content, available))`) and then shrink the items.
>
> ```html
> <div style="display:flex; flex-direction:column; align-items:center; width:800px">
>   <div style="display:flex">
>     <div>(text, 500px max-content)</div><div>(text, 500px max-content)</div>
>   </div>
> </div>
> ```
> Chrome 159: inner row 800px wide, items 400px (text wraps). Taffy 0.16.0: row 1000px wide at
> x = -100, items 500px.
>
> Cause: `determine_container_main_size`, `AvailableSpace::Definite` arm, returns the longest line
> length unclamped when there is a single line.
>
> Fix (this PR): for single-line *row* containers, use
> `min(max-content, max(min-content, available))`. max-content is the container's intrinsic
> max-content size (the existing intrinsic arm, factored out as `compute_intrinsic_main_size`, so
> items with a definite flex basis such as `flex: 1` count with their content); min-content is the
> sum of the items' min-content contributions, computed alongside the automatic minimum size in
> 9.2.3 (the same value for most items; measured separately only for scroll containers and items
> with an explicit `min-width`, and only when the container is fit-content). Column containers keep the current behaviour because an auto block size is
> content-sized. All existing tests pass. Gentest fixtures to add with the PR (record in Chrome):
> `flex_row_fit_content_in_centered_column` (the snippet above),
> `flex_row_fit_content_below_min_content`, `flex_row_fit_content_scroll_container_items`,
> `flex_row_fit_content_min_width_items`, `flex_row_fit_content_flex_1_items`,
> `flex_row_fit_content_absolute`.

## 2. Layout work counters

`src/tree/taffy_tree.rs`: `TaffyTree::counters` (`LayoutCounters`, re-exported from `taffy::tree`).
`TaffyView::compute_child_layout` counts every request, the requests that miss the node's cache
(`computed`) and, of those, the `PerformLayout` runs (`performed`); cache hits are
`requests - computed`. No behaviour change: the counters are plain integers next to the cache
lookup. oct-layout reports them per `LayoutEngine::compute` (`LayoutTree::counters`) so the core can
show how many nodes an incremental relayout actually laid out.

## 3. Nodes written by a layout pass

`src/tree/taffy_tree.rs`: with `TaffyTree::track_written` set, `set_unrounded_layout` (the one place
a layout pass stores a node's unrounded layout: in-flow, hidden, out-of-flow and root layouts)
appends the node to `TaffyTree::written`. A node not in the list kept its layout from the previous
pass, so oct-layout reads back only the written nodes after an incremental relayout instead of
walking the whole tree. Off by default; no behaviour change.

## 4. Containers laid out by the caller (inline formatting contexts)

`src/tree/taffy_tree.rs`: `TaffyTree::compute_layout_with_measure_and_inline` takes an
`InlineHook`: a function called, inside the node's cache lookup, for every node whose style has
the new `Style::bake_inline` flag (default false), before taffy's own dispatch. It returns `Some(LayoutOutput)` for a node
it lays out itself (oct-layout: a block container whose content is inline-level) and
`None` for the rest, which taffy lays out as before. The hook works on the tree through the
object-safe `InlineHost` trait (`TaffyView` implements it): node context and style, children,
`layout_child` (the cached `compute_child_layout` the built-in algorithms use),
`set_child_layout`, `child_layout` and `hide_child`. Out-of-flow children are returned as
`oof_candidates` and laid out by taffy's existing pass. `compute_layout_with_measure` is
`compute_layout_with_measure_and_inline(.., None)`: no behaviour change without a hook.

Why: taffy has no inline layout; an inline formatting context needs its atomic inlines (any
display) laid out by taffy, with caching, from inside the container's own algorithm.

## 5. The last baseline of a block container

`src/compute/block.rs`: `perform_final_layout_on_in_flow_children` also tracks the last baseline
(the last in-flow child's last baseline, else its first), and `compute_block_layout` returns it in
`Baselines::last` (it returned `from_first`). The first baseline is unchanged. An inline-block's
baseline is its last line box (CSS 2.1 10.8.1), so the inline formatting context aligns atomic
inlines by it. No other algorithm reads `Baselines::last`.

## 6. One cache entry for min- and max-content available heights

`src/tree/taffy_tree.rs`: `coalesce_block_size_constraint`, applied in `TaffyView::compute_child_layout`
(before the cache lookup, so the inline hook of patch 4 sees it too) and to the root's available
space in `compute_layout_with_measure_and_inline`. A min-content available height is passed on as
max-content for every node. `src/tree/cache.rs` is unchanged from upstream.

This is a layout change, not only a cache change. Browsers lay out a box under a min-content
block-size constraint exactly as under a max-content one, and `TaffyTree` has no writing modes, so
height is always the block axis. taffy 0.16.0 treated the two differently in places (a wrapping
column flex container wrapped its items against a min-content height), and those results now
follow the browser. Upstream taffy #1407 makes the same change.

**Bug.** In a tree where every level is (column flex, `align-items: center`) > (row flex, auto
width), the work grew with depth: taffy computed 125 node layouts per level at depth 8 and 465 at
depth 128. The cause is the number of distinct size requests a node receives per pass, not the
number of cache slots: patch 1 gives each node a third definite width (the clamped fit-content
width, besides its min- and max-content widths), and every width was requested under both a
min-content and a max-content available height, about 15 distinct requests against 9 entries.
They evict each other, and an evicted entry, when recomputed, re-requests its whole subtree, so
the work is exponential in depth for bad replacement orders. With this patch a node receives about
10 distinct requests, and computed per level stays flat with depth (table below).
The fit-content step itself adds no requests (traced: its child measurements are all cache hits).

**History.** The first version of this patch raised the cache to 16 entries. The second added
this coalescing, kept the column-wrap exemption described below and made the cache size a const
generic (`Cache<const N: usize = 9>`). oct never used another size, so the generic is gone again,
and so is the exemption (see Layout changes).

**Numbers** (`oct-layout/tests/fit_content_depth.rs`, release, taffy node layouts computed):

| depth | 9 entries (0.16.0 + patch 1) | 16 entries (first patch 6) | 9 entries + coalescing (0.16.0) |
| ---: | ---: | ---: | ---: |
| 8 | 996 (124.5 / level) | 283 (35.4) | 196 (24.5) |
| 16 | 2917 (182.3) | 539 (33.7) | 372 (23.2) |
| 32 | 9657 (301.8) | 1051 (32.8) | 724 (22.6) |
| 64 | 26297 (410.9) | 2075 (32.4) | 1428 (22.3) |
| 128 | 59577 (465.4) | 4123 (32.2) | 2836 (22.2) |

Dropping the generic and the exemption leaves these counts unchanged (none of these trees has a
wrapping column), as do the two variants in the same test file:
- (column, default stretch) > (auto-width row) > ... > text leaf: 25.5 / 24.2 / 23.6 / 23.3 / 23.2
  computed per level at depth 8 / 16 / 32 / 64 / 128, linear (guarded by the test).
- Columns with percent horizontal padding: 29.5 / 41.9 / 63.1 / 95.5 / 159.6 per level at depth
  4 / 8 / 16 / 32 / 64, still growing with depth. Known limit, recorded with a loose bound: the growth
  comes from patch 1, and this patch does not remove it.

**Layout changes** (the upstream XML suite at 0.16.0, 6697 Chrome fixtures, plus the 32 fixtures
#1407 adds and the 4 variants of `wrap_column_max_height_percent_in_max_content_parent` from the
#1298 stack, run against this vendored copy with all oct patches):
- The 6697 pass with and without the exemption.
- With the exemption, 12 of the #1407 fixtures fail (`wrap_column_as_column_flex_item_auto_min_size`,
  `gridflex_column_wrap_in_grid_definite_auto_row`, `gridflex_column_wrap_in_grid_min_content_row`,
  4 variants each); without it, all 32 pass.
- Without the exemption, `wrap_column_max_height_percent_in_max_content_parent` fails (4 variants):
  the container is 50 wide instead of Chrome's 100 (its max-content width is measured under a
  min-content available height, now passed on as max-content, so taffy sees one column). Upstream
  #1407 has the same result. Net: 12 failures become 4, so the exemption is removed.
- oct-layout-taffy-eval `tests/taffy_followups.rs` holds one of each in pure taffy:
  `column_wrap_item_auto_min_size_does_not_wrap` (passes; with the exemption the container was
  200 × 50 with the items in three columns) and `column_wrap_max_height_percent_in_max_content_parent`
  (ignored, asserts Chrome's 100).

**Verification.** oct-layout, oct-core and oct-layout-taffy-eval tests (48 binaries, 320 tests):
all pass. Vendored lib tests with oct's features (plus `calc`, which a 0.16.0 test needs to
compile): 173 pass; `style::tests::style_sizes` fails as it does before this change (it expects
the default feature set's `Style` size). `pnpm check` (all stages, including
the workspace tests with `oct-core/tests/layout_golden.rs`, Chromium vs painter parity, layers vs
painter pixels and the batch goldens): passes with no golden changed.

### Upstream

Upstream #1407 makes the same change (without an exemption). Drop this patch when a taffy release
contains #1407 or an equivalent. The const generic PR (#1426) is closed.

## 7. `last baseline` alignment (flex and grid)

`src/style/alignment.rs`: `AlignItemsKeyword::LastBaseline` (`AlignItems::LAST_BASELINE`; serde
tag `"LastBaseline"`). `src/compute/common/alignment.rs`: `child_last_baseline` (the reported
last baseline, else the first, clamped / synthesized for scroll containers like the first).

- Flexbox (`src/compute/flexbox.rs`): items with `align-self: last baseline` form a line's
  last-baseline sharing group (`participates_in_last_baseline_alignment`, `FlexItem::last_baseline`).
  With two or more items in a row line, their last baselines line up and the group sits at the end
  of the line (line cross size: largest ascent + descent of the group, as for the first group);
  otherwise, and in columns, an item aligns by its fallback `safe end`. A wrap-reverse line flips
  the group to the top. The container also reports `Baselines::last` (the endmost line: its
  last-baseline group, else its last item).
- Grid (`src/compute/grid/`): a row's last-baseline group gets a bottom shim
  (`GridItem::baseline_shim_at_end`, `resolve_row_last_baselines`) that makes the last baselines
  line up when the items are end-aligned; `align_item_within_area` takes the shim as (start, end).
  An item alone in its row, and `justify-self: last baseline`, align `end`. The container reports
  `Baselines::last` (the last row with items: its last-baseline group, else its last item).
- `src/compute/oof.rs`: the static position of an absolutely positioned box with `last baseline` is
  its fallback, `end`.

Before: there was no last-baseline alignment (oct-layout mapped it to the first baseline and the
CSS lint rejected it). First-baseline alignment is unchanged. oct-layout's inline formatting
context reads only `Baselines::first` of a flex / grid atomic inline, so the new `last` does not
move inline-flex / inline-grid boxes; a block container's last baseline (patch 5) can now come
from a flex / grid child. Checked against Chromium (`oct-core/tests/grid_auto`).

## 8. `aspect-ratio`: a known size transfers in content-size mode; min / max only into `auto`

`src/geometry.rs`: `Size::maybe_transfer_aspect_ratio` (a min / max constraint transfers through
the ratio only into an axis whose preferred size is `auto`). `src/compute/leaf.rs` (both sizing
modes) and `src/compute/block.rs` (the container and its items) use it for `min_size` / `max_size`;
`leaf.rs` in `SizingMode::ContentSize` also derives the missing axis of `known_dimensions` from the
ratio.

**Bugs** (`oct-core/tests/css_c1`, Chromium 159):
- A flex item with `flex: 1; aspect-ratio: 1` in a 300 wide row (`align-items: flex-start`, next to
  a 100 wide item) gets its hypothetical cross size from a layout with its used width (200) in
  `ContentSize` mode, where the leaf ignored the ratio: height 0. Chromium: 200.
- `width: 100px; aspect-ratio: 1; min-height: 150px` transferred the min height to a min width of
  150 and widened the box to 150 × 150. Chromium (css-sizing-4: transferred min / max apply to
  an `auto` size only): 100 × 150.

Flexbox items keep upstream's own transfer rules. Verified by the 27 Chromium cases of
`oct-core/tests/css_c1_chromium.rs` (aspect-ratio from width / height, border-box / content-box,
flex row / column items, grid items, min / max, `auto && <ratio>`, percentages, absolute,
degenerate) and the oct-layout suites.

## 9. Resolved percentages are LayoutUnits (1/64 px, truncated toward zero)

`src/util/mod.rs`: `layout_unit` (and `set_layout_units`, a process-wide switch, default on).
Every place that resolves a percentage against its basis goes through it:
`src/util/resolve.rs` (`MaybeResolve` for `LengthPercentage`, `LengthPercentageAuto`,
`Dimension`), `src/style/dimension.rs` (`LengthPercentageAuto::resolve_to_option`),
`src/style/compact_length.rs` and `src/style/grid.rs` (`resolved_percentage_size`,
`definite_value`, `definite_limit`, fit-content percentages) and
`src/compute/common/sizing_keyword.rs` (`fit-content(<percentage>)`).

**Why.** Blink stores a resolved length as a `LayoutUnit`: `MinimumValueForLengthInternal`
(`platform/geometry/length_functions.cc`) returns
`LayoutUnit(static_cast<float>(maximum_value * length.Percent() / 100.0f))`, and the float
constructor (`FixedPoint(float)`, `platform/geometry/layout_unit.h`) is
`ClampRawValue(value * kFixedPointDenominator)` = `base::saturated_cast<int>`, a truncation toward
zero. Chromium 159: `width: 10.999%` of 100px is 703/64 px (10.984375), `33.333%` of a 33.33px
box (itself 2133/64) is 710/64, `top: 27.4997%` of 40px is 703/64. Fixed lengths are truncated
the same way before they reach taffy (`oct_layout::layout_unit`, in `oct-core`'s
`layout_style`). `EPS` (0.004 of a 1/64 unit) keeps a product that lies on the grid but comes
out of f32 just below it (23 as 22.9999995) on the grid. From 1024 px on, one step of f32 is more than
that, so there it is two steps.

**Verification.** `oct-core/tests/layout_unit_chromium.rs` (14 cases, 78 boxes, exact to 1e-3 px:
68 differ from Chromium without LayoutUnits, none with them); the other Chromium suites
(layout, ifc, sticky, grid, css_c1: 1/64 px tolerance) unchanged. The frozen Swift-core goldens
(`oct-core/tests/layout_golden.rs`) predate LayoutUnits and run with the switch off.

## 10. `calc(<length> + <percentage>)` values resolve (no side table)

`src/util/mod.rs`: `length_percentage_calc(px, fraction)` makes a `CalcHandle` that carries the
value in its bits (the fraction as an `f32` in the high 32 bits, the length in whole 1/1024 px in the
low 32 bits shifted past the tag bits, at most 262144 px: a longer length ends there) and `resolve_length_percentage_calc(handle, basis)` resolves
it: `px + basis * fraction`, one LayoutUnit truncation (`layout_unit`, patch 9), as Blink's
`CalculationValue::Evaluate` then `LayoutUnit(float)`. `src/tree/taffy_tree.rs`:
`TaffyView::resolve_calc_value` calls it (upstream returns 0.0: `TaffyTree` has no calc storage).
oct-layout enables the `calc` feature and passes the same resolver to `compute_leaf_layout`.

**Why.** oct-core used to hand `calc(100% - 1px)` to taffy as `100%` (the length part dropped):
shadcn's TabsTrigger (`h-[calc(100%-1px)]` in a 32px list with 3px padding) was 26px tall on every
native host, Chromium 25.

**Verification.** `oct-core/tests/layout_calc.rs` (flex item height, width / height / max-width /
margin / padding / absolute insets with both parts); parity5 Windows shadcn cells.

## 11. A transform or filter is the containing block of out-of-flow descendants

`src/style/mod.rs`: `Style::contains_out_of_flow` (default `false`), and `Style`'s
`CoreStyle::is_containing_block` returns `ContainingBlockClaims::ALL` when it is set (otherwise the
upstream default: `absolute` for a positioned node, never `fixed`). oct-layout sets it for a box
with a `transform` (or `translate` / `rotate` / `scale`) or a `filter`.

**Why.** CSS Transforms 1 §3 and Filter Effects 1 §1: such a box is the containing block of its
`position: absolute` and `position: fixed` descendants, whatever its own `position`. A fixed toast
inside a transformed card was placed against the viewport on every native host; Chromium places it
against the card.

**Verification.** `oct-core/tests/fixed_containing_block.rs` (Chromium 159 rects).

## 12. Removed: a device scale for LayoutUnits

This patch let a caller set the device px per CSS px that `layout_unit` (patch 9) divides, per thread.
BakeNative never set it, so the scale was always 1. `layout_unit` truncates to whole 1/64 of a px,
in the px the caller lays out in. bake-core lays out in device px (`src/layout/device_grid.rs`), so these
are Blink's units.

## 13. A size transferred through an aspect ratio is a LayoutUnit

`src/geometry.rs` (`Size::maybe_apply_aspect_ratio`), `src/compute/leaf.rs` (a leaf's height from
its width) and `src/compute/flexbox.rs` (the flex basis and the cross-size transfer of an item with
a ratio): the transferred size goes through `layout_unit` (patch 9), truncated to whole 1/64 px.
oct-core's `<svg>` measure and `<img>` sizing (`image::replaced_size`) do the same.

**Why.** Blink computes it with `LayoutUnit::MulDiv`, which truncates: an `<svg viewBox="0 0 84
108">` 80 px wide is 205.714 device px tall at 2x, stored as 205.703125 (102.8515625 CSS px). The
f32 quotient (102.857) moved every box below by 0.0056 px, enough to tip a device-px snap (a span
at 1642.4955 device px snapped to 1643 where Chromium's at 1642.484 snapped to 1642: app-starter's
third link on Android).

**Verification.** `oct-core/tests/layout_unit_device_scale.rs`
(`a_ratio_transferred_size_is_a_layout_unit`, 2x and 1x).

## 14. `layout_unit` is public

`src/util/mod.rs`: `layout_unit` (patch 9 and 12) is `pub` instead of `pub(crate)`. No behaviour
change.

**Why.** bake-core lays tables out through the inline hook (patch 4): Chromium distributes a
table's width over its columns in LayoutUnits (each column's share truncated to whole 1/64 device
px, the last one taking the remainder), so the hook truncates as taffy's own algorithms do.

**Verification.** `bake-core/tests/table.rs` (column widths such as 82.875 and 128.390625 at 1x).

## 15. Dirtying passes through nodes an inline hook places

`src/style/mod.rs`: `Style::bake_hook_part` (default false). `src/tree/taffy_tree.rs`:
`TaffyTree::mark_dirty` goes on to the parent of a node whose cache is already empty when that
node has the flag, instead of stopping there.

**Why.** Taffy stops marking at the first ancestor whose cache is empty, assuming that its own
ancestors are dirty too. bake-core's table hook (patch 4) lays out each cell's content box
through the cache but places the cells, rows and row groups with `set_child_layout`: their caches
are always empty, so a change inside a cell (a `colSpan`, a text, a style) stopped at the cell
and the table kept its cached layout. bake-core sets the flag on those parts.

**Verification.** `bake-core/tests/table.rs` (`col_span_follows_the_attribute`,
`a_table_relays_out_after_changes`).

## 16. Custom calc handles for non-linear CSS math expressions

`src/util/mod.rs`: `custom_calc_handle(id)`, `custom_calc_id(handle)`, and
`set_custom_calc_resolver(fn(u32, f32) -> f32)`. Handles encode a non-zero 29-bit expression ID
in the low 32 bits (`id << 3`) with the high 32 bits set to zero, distinguishing them from patch
10's `length_percentage_calc` (whose high 32 bits carry a non-zero `f32` fraction).
`resolve_length_percentage_calc` dispatches custom calc handles to the registered resolver and
applies `layout_unit` (patch 9/12).

**Why.** Non-linear percentage-dependent CSS math expressions (`min(200px, 100%)`,
`clamp(100px, 50%, 180px)`, `calc(100% - min(40px, 20%))`, `max(12px, min(10%, 32px))`) cannot
be represented as a single `px + fraction * basis` pair; interning them in `bake-css` and
dispatching through `CalcHandle` lets every Taffy algorithm (block, flex, grid, leaf, table)
resolve them against the exact containing-block basis without breaking `CompactLength`'s `Copy`
64-bit representation on 32-bit or 64-bit targets.

**Verification.** `bake-core` `css_bridge::tests_layout::nested_and_mixed_percent_math_layout`,
`layout::style_map::tests::negated_sum_handles_lengths_percentages_and_math`.

## 17. Post-layout `BaselineHook` and unclamped inline baselines

`src/tree/taffy_tree.rs`: `BaselineHook<'a, NodeContext>` and `TaffyTree::compute_layout_with_hooks`
invoke an optional post-layout baseline hook at the end of `TaffyView::compute_child_layout`'s
cache-miss closure for every node (both leaves and containers). `src/style/mod.rs` /
`src/style/flex.rs` / `src/compute/flexbox.rs`: `Style::bake_unclamped_baseline` (default `false`)
lets inline-level boxes with shifted `vertical-align` or CSS 2.2 §10.8.1 bottom-margin-edge
baselines bypass flex scroll-container baseline clamping inside synthetic inline rows.

**Why.** Taffy's `measure_function` only runs on leaf nodes (`has_children == false`), so non-leaf
atomic inline boxes (such as `<span style="display: inline-block; vertical-align: middle"><svg/></span>`
or `inline-flex` wrappers containing `<svg>`) never ran `vertical-align` baseline adjustment and
aligned as `baseline`, and `overflow: hidden | auto` inline boxes had shifted baselines clamped to
`[0, height]`.

**Verification.** `bake-core` `tests/vertical_align_middle.rs`.

## 18. Forced line breaks (`Style::flex_break_after`) in inline flex rows

`src/style/mod.rs` / `src/style/flex.rs`: `Style::flex_break_after` (default `false`) and
`FlexboxItemStyle::flex_break_after`. `src/compute/flexbox.rs`:

- `split_forced_flex_lines` splits flex items into lines after each item with `break_after: true`.
  `collect_flex_lines` calls it for `!constants.is_wrap` when any item sets `break_after`, for
  indefinite main size, and for `AvailableSpace::MaxContent`.
- Under `AvailableSpace::Definite` and `AvailableSpace::MinContent`, a zero-width forced break
  (`child.break_after && child.hypothetical_outer_size.main <= 0.0`) stays on the current line to
  terminate it rather than soft-wrapping onto a fresh empty line when the preceding item filled or
  exceeded the available width.
- Single-line cross-size shortcuts in `determine_hypothetical_cross_size` and `calculate_cross_size`
  gate on `!constants.is_wrap && flex_lines.len() == 1` (`is_single_line`) so `!constants.is_wrap`
  containers split into multiple lines by forced breaks (`white-space: pre` / `nowrap` + `<br>`)
  with explicit `height` or `min-height` lay out subsequent lines directly below line 0 instead of
  stretching line 0 to the container's height.

**Why.** `bake-core` maps inline paragraphs and anonymous inline runs onto Taffy flex rows. `<br>`
and preserved trailing newlines in `pre` / `pre-wrap` / `pre-line` must force a line break without
wrapping a zero-width `<br>` onto an extra blank line after wrapped text, and without stretching
line 0 across explicit/min heights under `white-space: pre` / `nowrap`.

**Verification.** `bake-core` `tests/br_line_breaks.rs`, `tests/inline_text.rs`.

## 19. Constrain the cross size before transferring a flex item's aspect ratio

In [`src/compute/flexbox.rs`](src/compute/flexbox.rs), `generate_anonymous_flex_items` resolves
the item's minimum and maximum sizes against the same percentage basis as its preferred size.
When the main size is automatic, it clamps the definite cross size before applying the aspect
ratio. An explicit main size stays unclamped at this step
([CSS Sizing 4 §4.4](https://www.w3.org/TR/css-sizing-4/#aspect-ratio-size-transfers)).

**Why.** In [#302](https://github.com/gronxb/bake-native/issues/302), a 120 × 80 image with
`max-width: 100%` and `height: auto` rendered at 90 × 60 in a 90px column. The column still
reserved 80px based on the original width, moving the next row 20px too far down.

**Verification.** When updating Taffy, run
[`image_flex_sizing.rs`](../../crates/bake-core/tests/image_flex_sizing.rs) for both flex directions.
The [`layout/flex-cross-constraint-before-ratio-transfer` fixture](../../../../tests/conformance/wpt/css/css-layout.json)
checks that the column and ratio box are both 60px tall and the next row starts at y = 60px
in `wpt_layout` and `pnpm conformance:css-diff`.

## 20. Definite item widths in a fit-content row

In `src/compute/flexbox.rs`, `determine_flex_base_size` uses the item's definite preferred
main size when calculating its min-content contribution for patch 1. It clamps that
contribution to the item's minimum and maximum sizes (CSS Flexbox §9.9.3).

In the Chromium fixture `layout/fit-content-row-below-min-content`, a 60px label, an 8px
gap and an empty 32px box set a 100px minimum for the row. Counting only the empty box's
content lets the row shrink to its parent's 90px width and squeezes the label to 50px.

Drop this change when upstream sizing preserves the 100px row and 60px label without it.
Verify both the WPT layout suite and the Chromium layout differential before removal.

## 21. The item lists of blocks are used again

A `TaffyTree` keeps the emptied `Vec<BlockItem>`s of the blocks it has laid out (`BlockItemLists` in
[`src/compute/block.rs`](src/compute/block.rs)). `generate_item_list` fills one of them, and `compute_inner`
gives it back on every way out. `LayoutBlockContainer::block_item_lists` hands them out; a tree without them
allocates as before. A tree keeps at most 16 lists with room for 16 items each. Neither function is inlined:
`compute_inner` is recursive, so what it holds counts for each nested block.

**Why.** The page of an app is a chain of blocks: the window, `html` and `body`. Each took one heap
allocation in every layout, so three in every commit that runs one. An item inside the recursive function
(`SmallVec<[BlockItem; 1]>`) takes 576 bytes more stack for each nested block.

**Verification.** `bake-core` `tests/page_root_allocations.rs`.

## 22. A stretched flex item is never smaller than its padding and border

In `src/compute/flexbox.rs`, `determine_used_cross_size` floors the cross size of a stretched item
by its padding and border (CSS Sizing 3 §5.2). The item itself always got this size, but the
container aligned it by the smaller one.

**Why.** In a right-to-left column of 13px, a child with 11px of padding on each side stood at 0
instead of -9px (Chromium 159.0.8154.6), so a scroll container had nothing to scroll.

**Verification.** `bake-core` `tests/rtl_scroll_box.rs`,
`a_stretched_child_that_does_not_fit_starts_at_the_start`.

## 23. Flex item margins and column bases during intrinsic sizing

In `src/compute/flexbox.rs`, `compute_intrinsic_main_size` clamps the box before adding
its margin. Otherwise a negative margin can increase the content contribution.
For a column child with a specified height, use the hypothetical outer main size.
The flex basis already accounts for that height when the basis is auto.

Remove when upstream matches the Chromium margin and nested basis cases in
`bake-core/tests/flex_margins.rs` without this change.

## 24. Distribute flex space in layout units

In `src/compute/flexbox.rs`, split the remaining 1/64 units by unfrozen grow or
scaled shrink weights from the last item back. Round cumulative gap offsets
separately from the leading inset and snap centered cross-axis offsets.
The floating-point path remains available when layout units are disabled.

Remove when upstream matches the Chromium widths and offsets in
`bake-core/tests/flex_units.rs` and the column stability cases in `flex_columns.rs`.

## 25. Fractional grid tracks

In `src/compute/grid/track_sizing.rs`, carry the fractional part of each growing
track to the next growing track in layout units. A track consumes the carry if the
result reaches its minimum. Fixed gaps and shares below the minimum leave it intact.

Remove when upstream passes the fractional track cases in
`bake-core/tests/grid_placement.rs` without this change.

## 26. A grid without children has its tracks

**Files:** `src/tree/taffy_tree.rs`, `src/compute/grid/mod.rs`, `src/compute/grid/track_sizing.rs`,
`src/compute/grid/types/named.rs`

A box without children was always measured as a leaf, so a grid lost its tracks and gaps with its last child.
`TaffyTree::is_empty_grid` lets the caller say which of these grids have no content of their own. Such a grid stays a leaf, which
already handles `aspect-ratio`, percentages and limits, but the sum of its tracks (`empty_grid_tracks`) is its content now. With
a ratio the content holds the height open only where the height and the minimum height are automatic.
Percentage tracks of a grid without items no longer resolve against its minimum size. Without the function nothing changes.
Boxes that are no grid do not ask it, and the tracks are not computed without a template or when both sizes are known already.
`build_empty_grid` places nothing and reads no names, and the lists of its tracks are those of the last such grid
(`EmptyGridTracks`), so an empty grid allocates nothing. The largest size of the grid limits the sum, as it limits the content of a
grid with children.

The tracks are not content that reaches out of the grid, so they are no part of the range of a box around it. Only a grid that
scrolls has them in its own range (`empty_grid_overflow`), from the first to the last and with the padding after them.

Remove when upstream passes `a_grid_without_children_has_its_tracks` in `bake-core/tests/intrinsic_grids.rs` without this change.

## 27. Flexible columns stay in the room of a grid that is as wide as its content

**Files:** `src/compute/grid/mod.rs`, `src/compute/grid/track_sizing.rs`, `src/compute/grid/lanes.rs`,
`src/compute/grid/types/grid_item.rs`, `src/compute/flexbox.rs`

Without a width of its own a grid expanded its `fr` columns to the largest max-content contribution, also when the sum was wider
than the room it got. The fit-content width is the room then, or the least width of the columns if that is wider (CSS Sizing 3
§5.1). The columns are sized again without room, for their least width, and then for the final one. Only a grid with `fr` columns
that do not fit does this.

The width of the grid is not known while its content is measured, and a percentage counts as `auto` then. A track such as
`minmax(10%, 1fr)` therefore has an intrinsic minimum, so `determine_if_item_crosses_flexible_or_intrinsic_tracks` asks for the
size too.

A row that wraps and holds such a grid took the largest content of its lines. It is now as wide as its room, or as its widest item
at its narrowest (CSS Sizing 3 §5.1), and the lines are collected once more when that is wider than the room. The padding and
border of an item hold it open before its margin is added, so a negative margin takes from them too.

Three more sizes of an item decide how wide such a grid or a column is. An item with `width: min-content` or `max-content` in a
column has the height that it has at that width. The smallest size of a grid item counts its padding and border. Under a
min-content constraint a `min-width` of its own takes the place of its content (`uses_limited_contribution`).

With patch 26 the grid function has two callers and is no longer inlined, so each nested grid took 928 bytes more of the stack.
`compute_grid` is therefore five functions. `build_grid` runs before the track sizes, `align_grid`, `place_items` and `finish_grid`
after them. Only `compute_grid` is on the stack while the boxes inside are measured, and only `place_items` with it while they get
their final layout. The code of the parts is as before.

Remove when upstream passes `flexible_columns_stay_in_the_room_of_the_grid` in `bake-core/tests/intrinsic_grids.rs` without this
change.

## 28. A measured block with a known size still passes the margin of its children up

**Files:** `src/compute/block.rs`, `src/compute/flexbox.rs`, `src/tree/cache.rs`, `src/tree/taffy_tree.rs`, `src/tree/traits.rs`

A block that only measures itself returned at once for a child whose width and height are known. The margin that goes through the
upper edge of that child (CSS 2.2 §8.3.1) was lost, and the block around it came out too low by this margin. The final layout of
the child knew it and placed it lower, so the content ran out of the box. The child now computes its margins also while it is
measured, as one with an automatic height does already. It still returns at once when no box inside has a margin that could go
through, unless its height is 0 and margins may go through all of it. `has_margin_at_start` reads the styles of the first boxes
for this. Each node keeps the answer until it or a box in it changes (`margin_at_start`), so each box is read once. A hidden box
has neither an answer nor a cache entry.

The last margin stays in a box whose height comes from its ratio, and in one whose content is higher than its `max-height`.

A margin in percent takes from a width. A column that is as wide as its content measured its heights first and took the
percentage from another width. It now finds its width first, when `has_percent_margin_inside` says that there is such a margin.
Each node keeps this answer too, and only these columns are measured twice.

Such a child now keeps an answer for a height of its parent, which the cache did not compare. A box whose `height`, `min-height` or
`max-height` is in percent uses a cached answer only for the same height of the parent (`Cache::get_for`).

Remove when upstream passes `a_margin_that_goes_through_a_box_with_a_height_makes_the_box_around_it_higher` in
`bake-core/tests/placed_margins.rs` without this change.

## 29. A limit does not go through the ratio into an axis with a size of its own

**Files:** `src/compute/flexbox.rs`, `src/compute/grid/mod.rs`, `src/compute/grid/alignment.rs`,
`src/compute/grid/types/grid_item.rs`, `src/compute/oof.rs`

Patch 8 does this for blocks and leaves. Flex containers, flex items, grids, grid items and absolute boxes still turned a minimum
height into a minimum width where the style gives a width. So `width: 100%; aspect-ratio: 16 / 9; min-height: 300px` became
533 px wide in a card with 358 px of room. Each of these places now uses `Size::maybe_transfer_aspect_ratio` with the size
of the style (CSS Sizing 4 §5.1). A flex item stores the size from the ratio as its main size, so `size_style` tells it apart.

A grid does this only when it finds its own size. When the box around it gives the size, the grid does not look at its `width` and
`height`, and the limit through the ratio is all that bounds the height of its tracks. So it is used as before there, and a
`display: grid` box with a ratio and a limit is still too wide or too high in a flex row or column.

Remove when upstream passes `bake-core/tests/ratio_limits.rs` without this change.

## 30. The automatic height of a placed grid

In `src/compute/grid/mod.rs`, give an absolute or fixed grid no limit to its height while its
content is measured. The height of the containing block limited its rows, so an item that clips
or scrolls got as low as the containing block. An automatic height is the height of the content
(CSS Sizing 3 §5.1). Only the grid takes this height: a flex container without a limit measures
an item with a `height`, a `max-width` and a ratio in another way, and gets too low.

Remove when upstream passes `a_placed_grid_is_as_high_as_an_item_that_clips` in
`bake-core/tests/grid_placement.rs` without this change.

## 31. Where the tracks of a grid without children lie

In `src/tree/taffy_tree.rs`, keep the detailed layout of an empty grid (patch 26) as of any other, because a `body` that scrolls
ends at its tracks. The leaf that measures it knows their sums only. `TaffyTree::keeps_empty_tracks` says for
which grids: here the boxes of the page, because nobody asks for the tracks of another empty grid.

Remove when upstream lays out a grid without children as a grid.
