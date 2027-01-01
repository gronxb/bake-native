# Two regressions of `overflow: clip` beside a scrolling axis (#1719)

Test sources for `native/rust/crates/bake-core/tests/`. Run one with
`cargo test -p bake-core --features url-ffi --test clip_absolute_text`.

- `clip_absolute_text.rs`: an absolute text whose text changed without a layout keeps its new width when `hidden` <-> `clip`
  moves the start of the content around it. Expected: the width in a new page, in the core and in the frame for the host.
- `clip_scroll_offset.rs`: a scrolled box reads (0,0) while both axes are `clip` (or `visible clip`), sends no `scroll` event,
  and is at its old offset after the way back. Expected values: Chromium 159.0.8154.6, a `div` with the same `overflow`.
