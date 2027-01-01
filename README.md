# Review cases of #1728: the font and the end spaces of a text without an element

PARENT is `9724c79d731e`, HEAD is `794e2c170c4a`. "Text" here is an anonymous text (`data-bake-text`): it has no style of its own and is drawn with the font of the box around it.

State: compiled and run on both commits (Linux, mock host). **PARENT: 7 passed, 0 failed. HEAD: 0 passed, 7 failed**, each for the reason in the table.

## How to run

Copy `text_font_review_cases.rs` to `native/rust/crates/bake-core/tests/`. From the root of the repository:

```sh
cargo test --locked --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --test text_font_review_cases
```

## Values

PARENT has the right value in each row. HEAD sends 0 texts in each row.

| Case | Right (a page built new) | HEAD |
|---|---|---|
| 1. The same CSS under a new key, then `insert_node` moves the text out of a box with `font-family: Mono`, one commit | `Times` | `Mono` |
| 1. The same, into that box | `Mono` | `Times` |
| 1. Out of a box with `font-synthesis: weight` / into it | 3 / 1 | 1 / 3 |
| 1. Out of a box with `display: contents` / into it | `"12 34.5"` / `"12 34.5 "` | `"12 34.5 "` / `"12 34.5"` |
| 2. No stylesheet. A box gets `style="padding: 4px"`, commit. Then another height of the window | `Times` | empty family |
| 2. The same, and the `style` goes | empty family | `Times` |
| 2. No stylesheet. `style="display: inline-block"` comes / goes in the commit of another width | `Times` / empty family | empty family / `Times` |

The order matters in case 1. HEAD is wrong only when the change of the stylesheet (or of the safe area) comes BEFORE the move in the same commit. With the move first, or the move alone, HEAD is right too; the tests run both orders.

On HEAD a wrong value stays: later commits with the same CSS, another height or another safe area send nothing for it.

Case 2 directly after the `style`, before the window changes: PARENT and HEAD are both wrong. That is older than this change and the tests do not check it. In Chromium 159 the family is `Times New Roman` before and after the `style`.

## How often

60,000 random sequences and 5,342 made by hand, right on PARENT and wrong on HEAD: case 1 in 2 and 24 of them, case 2 in 16 and 2. Two more random seeds are not one of these cases:

- 44811: the new page and PARENT differ from Chromium, HEAD does not.
- 7918: see below.

## Seed 7918 (`container_loop_7918.rs`, prints only)

A paragraph is a query container whose width comes from its own text, and its `@container` rule takes parts out of that text. PARENT and HEAD both change between two layouts at every restyle and do not settle in 8 commits. Each is equal to a new page at every second commit. In Chromium the container has the width 0, so the rule never applies. In that page neither commit has a layout that stays. This is older than #1728.

## Causes (read in the code, not proved by a repair)

- Case 1: `restyle_moved` in `doc/child_positions.rs` (line 44) gives a moved node `DIRTY_TEXT`, but only while `css.invalidation()` has an index. After a change of the stylesheets there is none until the next commit. `link_child` in `doc/tree.rs` then marks only `DIRTY_INHERIT | DIRTY_LAYOUT`, and `pass_font_to_texts` in `doc/restyle.rs` marks only texts in a box whose own font changed. Before, the `DIRTY_TEXT` of `mark_all_dirty` covered this.
- Case 2: `css_font_family_changed` in `css_bridge/diff.rs` (lines 118 and 119) answers "the same" for no style and `["Times"]`, but `run_font` in `doc/text_measure.rs` gives the host an empty family for the first and `Times` for the second. The first and the last stylesheet of a page have `Texts::Send` for this reason; a `style` attribute without any stylesheet has nothing.
