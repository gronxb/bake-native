# Probe: the box of the page root (`html`, `body`, `#root`)

Not for `main`. 20 rows, native core against Chromium 159; 5 differ. The lines are those of `main` `344a6ecff`.

- Core: `cargo test -p bake-core --features url-ffi --test zz_page_root_probe -- --nocapture` in `native/rust`.
- Chromium: `node probe/page-root/chromium.mjs <directory of the playwright-core package>`.

The core rows were printed at `28ae82dcb` (#736), not at `main`.

| Page rule | Style of the child | Chromium | Core |
|---|---|---|---|
| root 100% | `width: 100%; height: 100%; flex-shrink: 0` | 280 x 160 at 0,0 | **280 x 0 at 0,0** |
| root 100% | `flex: 1` | 280 x 0 at 0,0 | 280 x 0 at 0,0 |
| root 100% | `min-height: 100vh` | 280 x 160 at 0,0 | 280 x 160 at 0,0 |
| root 100% | `width: 280px; height: 160px; flex-shrink: 0` | 280 x 160 at 0,0 | 280 x 160 at 0,0 |
| root flex | `width: 100%; height: 100%; flex-shrink: 0` | 280 x 160 at 0,0 | **280 x 0 at 0,0** |
| root flex | `flex: 1` | 280 x 160 at 0,0 | **280 x 0 at 0,0** |
| root flex | `min-height: 100vh` | 280 x 160 at 0,0 | 280 x 160 at 0,0 |
| root flex | `width: 280px; height: 160px; flex-shrink: 0` | 280 x 160 at 0,0 | 280 x 160 at 0,0 |
| body min | `width: 100%; height: 100%; flex-shrink: 0` | 264 x 0 at 8,8 | 264 x 0 at 8,8 |
| body min | `flex: 1` | 264 x 0 at 8,8 | 264 x 0 at 8,8 |
| body min | `min-height: 100vh` | 264 x 160 at 8,8 | 264 x 160 at 8,8 |
| body min | `width: 280px; height: 160px; flex-shrink: 0` | 280 x 160 at 8,8 | 280 x 160 at 8,8 |
| root min flex | `width: 100%; height: 100%; flex-shrink: 0` | 264 x 0 at 8,8 | 264 x 0 at 8,8 |
| root min flex | `flex: 1` | 264 x 160 at 8,8 | **264 x 0 at 8,8** |
| root min flex | `min-height: 100vh` | 264 x 160 at 8,8 | 264 x 160 at 8,8 |
| root min flex | `width: 280px; height: 160px; flex-shrink: 0` | 280 x 160 at 8,8 | 280 x 160 at 8,8 |
| same, margin 0 | `width: 100%; height: 100%; flex-shrink: 0` | 280 x 0 at 0,0 | 280 x 0 at 0,0 |
| same, margin 0 | `flex: 1` | 280 x 160 at 0,0 | **280 x 0 at 0,0** |
| same, margin 0 | `min-height: 100vh` | 280 x 160 at 0,0 | 280 x 160 at 0,0 |
| same, margin 0 | `width: 280px; height: 160px; flex-shrink: 0` | 280 x 160 at 0,0 | 280 x 160 at 0,0 |

## Where the values are lost today
- NOT in the cascade: bake-css already computes html, body and #root (bake-css/src/resolver.rs:476-492, 518).
- bake-core/src/doc/restyle.rs:59: `use_css = !is_root && ...`: the root node never gets a cascaded style.
- restyle.rs:82: display is set to block as soon as a stylesheet is there; #root's display is not read.
- restyle.rs:85-122: only some values come over by hand: background (html, body), overflow-y, direction, font size, body margin.
- layout/style_map.rs:138-167: the root returns early with width = window, height = auto, min-height = window; only padding is read.
- The build accepts the rule: examples/codex-relay and examples/streaming-chat ship `height: 100%` on html/body(/#root).

## Plan (one definition, in the core; hosts only get the frame, as today)
1. New pure module bake-core/src/layout/page_root.rs: (html, body, #root styles, window) -> inner box: height auto or definite, min-height, display, flex direction / align / justify / gap. Percent chain as on the web: html of the window, body of html, #root of body; a percent of an auto height is auto.
2. restyle.rs asks it instead of the fixed block. style_map.rs lays the children out in that box. The root's own view stays at least as high as the window (page colour, page scroll, hit testing unchanged).
3. Read the styles through page_styles(), so classes that JavaScript sets on html/body count.
4. No new work per commit: computed when the stylesheets, the page's html/body or the window change, not per node.
5. What the box cannot take (e.g. position, transform on #root): list it; build error, or a line in the support list.

## Tests, red first
- Core table against Chromium: the rows of the probe, plus content higher than the window (page scrolls), body margin 8, height 50%, body padding, offset root smaller than the window.
- Same page on both renderers and one E2E page on five targets.

## Risk
- Changes pages that carry the rule today without effect: codex-relay, streaming-chat (pictures before/after).
- Children of a flex #root may shrink, as in Chromium; today's comment in restyle.rs names that as the reason for the block.
- Without any stylesheet: separate line in #1160, not touched.
