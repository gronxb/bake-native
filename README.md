# Review cases of #1728: the font of a text without an element

PARENT is `9724c79d731e`, HEAD is `794e2c170c4a`. "Text" here is an anonymous text (`data-bake-text`): it has no style of its own and is drawn with the font of the box around it.

State of this folder: **the Rust file is NOT COMPILED and NOT RUN yet.** The inputs come from a comparison that did run (see "What ran").

## How to run

Copy `text_font_review_cases.rs` to `native/rust/crates/bake-core/tests/`. From the root of the repository:

```sh
cargo test --locked --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --test text_font_review_cases
```

Wanted: all 6 tests pass on PARENT and fail on HEAD. After the repair they pass.

## Values

| Case | Right (a page built new) | PARENT | HEAD |
|---|---|---|---|
| 1. The text moves (`insert_node`) out of a box with `font-family`, in the commit that registers the same CSS under a new key | `Times` | `Times` | the old family stays, 0 texts sent |
| 1. The same with `font-synthesis: weight` | 3 | 3 | 1, 0 texts sent |
| 2. No stylesheet. A box gets `style="padding: 4px"`, commit. Then the height of the window changes | `Times` | `Times` | empty family, 0 sent |
| 2. The same, and the `style` goes | empty family | empty family | `Times` stays |
| 2. No stylesheet. `style="display: inline-block"` comes in the commit of another width (seed 10880) | `Times` | `Times` | empty family, 0 sent |

On HEAD the wrong value stays. Later commits that restyle the page (the same CSS, height, safe area) send nothing for it.

Case 2 directly after the `style`, before the window changes: PARENT and HEAD are both wrong. That part is older than this change, and the tests do not check it.

## What ran and what did not

- Ran: the state comparison (random and made by hand), on `be86788daf41` and its parent `c1606bfc7948`. The change of #1728 has the same patch-id there and on HEAD. The values in the table come from it: seeds 51128 (family), 31366 (synthesis), 1004344 (`style` comes), 1004346 (`style` goes), 10880 (one commit with the width). The tests use simpler boxes than the two random seeds of case 1.
- Ran in Chromium 159: a text that moves from a box with another family to a plain box has the same family and width as on a page built new. Without a stylesheet the family is `Times New Roman` before and after `style` on the box.
- Did not run: this Rust file. Also only expected, not seen: the move INTO the box with the other font, the move before the stylesheet in the same commit, and the `style` that goes in the commit of another width.

## Causes (read in the code, not proved by a repair)

- Case 1: `doc/tree.rs`, `link_child` marks a moved child only with `DIRTY_INHERIT | DIRTY_LAYOUT`. The text has no style of its own to compare, and `pass_font_to_texts` in `doc/restyle.rs` marks only the texts in a box whose own font changed. Before, the `DIRTY_TEXT` of `mark_all_dirty` covered this.
- Case 2: `css_bridge/diff.rs`, `css_font_family_changed` answers "the same" for no style and `["Times"]` (lines 118 and 119). But `run_font` in `doc/text_measure.rs` gives the host an empty family for the first and `Times` for the second. The first stylesheet of a page has `Texts::Send` for this reason; a `style` attribute without any stylesheet has nothing.
