# Probes for #1728

PARENT is `15df7cce487f`, HEAD is `6c4d84305974`. The probes print what they see and assert only their setup, so a green run is no proof: read the lines.

Copy the `.rs` files to `native/rust/crates/bake-core/tests/`. From the root of the repository:

```sh
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi --test rv_hidden -- --nocapture
```

Use the other file names the same way. All run on the mock host. "Right" means: the same text runs as a page built new in the same state. Empty runs are left out, as a restored paragraph has them and draws nothing with them.

| File | What it shows | Expected | PARENT | HEAD |
|---|---|---|---|---|
| `rv_hidden.rs` | A text changes while it is `display: none`. Then a width, a stylesheet or a class above shows it | 0 wrong of 720 | 28 wrong, all right after the next height | 64 wrong, all stay wrong after the next height |
| `rv_transition.rs` | The last frame of a color transition has no tab stops, `break-all` break points, cut of a last line break or balanced lines. Then the page restyles | 0 wrong of 33 after the last frame, 0 after the restyle | 12 and 4 | 12 and 12 |
| `rv_container.rs` | The paragraph itself is the query container, and an `@container` rule restyles a part of it | 0 wrong of 80 | 0 wrong | 24 wrong, all stay wrong after the next height |
| `rv_container.rs`, lines `CONTAINER-NEW` | The same page built new, with `text-transform` or `display: none` on the part | 0 | 8 | 8 |
| `rv_hidden_part.rs` | Texts sent per restyle of an unchanged page with 100 paragraphs, each with a `display: none` part | 0 | 100 | 100 |
| `rv_more_sends.rs` | Texts sent when a class changes 100 boxes with a text of their own | hidden to shown 0, flex to grid 0, block to grid 100, block to flex with `pre-line` 100 | 0 in all four: two right, two too few | 100 in all four: two right, two too many |

## Causes

- `rv_hidden`: `host_apply.rs` clears all marks of a node that is hidden itself, also the mark of a text that the host does not have yet. PARENT marked every text again when the page restyled.
- `rv_transition`: `animation.rs` sends the text with `apply_text_transform` only, where a commit uses `format_host_display_text` or the balanced lines. This is wrong on PARENT too. There the next height or stylesheet repaired it.
- `rv_container`: `resolve_container_queries` restyles the children of the container, but not the layout box of the paragraph, which is the container here. On PARENT the paragraph still had the mark of the whole page.
- `rv_hidden_part`: the marks of a hidden part stay set (`0x1fff` in the output), so `paragraph_marks` finds a changed text each time.

`diagnostic.patch` is no proposed fix. With it, `rv_hidden` and `rv_container` have 0 wrong cases, and the random comparison has no text that is right on PARENT and wrong on HEAD.
- `rv_more_sends`: `mark_layout_children_dirty` marks each text without an element for any change of `display`, also when its spaces stay as they were.

## A missing test

Take `DIRTY_CHILDREN` out of `OTHER_TEXT` in `layout_pass.rs`: all 1,766 tests of bake-core still pass. But a part that moves inside its paragraph is then not sent, and 42 of 1,500 random pages have another result. A test that moves a part of a paragraph would notice it.
