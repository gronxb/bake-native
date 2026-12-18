---
"@bake-native/core": patch
---

Fix native CSS layout, custom property propagation, SVG paint resolution, and stacking order:

- Honor `word-break: keep-all` during `min-content` text width measurement so CJK and Hangul words stay intact instead of breaking per character, while preserving `word-break: break-all`, `overflow-wrap: anywhere`, hyphen break opportunities, and CJK closing punctuation rules.
- Keep non-empty `display: inline-flex` and `display: inline-block` elements (such as containers holding `<img>` or `<svg>`) and `display: inline` replaced elements (`<img>`, `<svg>`, `<video>`, `<canvas>`) inline and shrink-to-fit inside paragraphs instead of forcing block line breaks.
- Detect parent CSS custom property (`--*`) updates during restyle and propagate inheritance so descendants referencing `var()` repaint and relayout automatically for colors, dimensions, backgrounds, effects, and `font-family`.
- Resolve inline `<svg>` and SVG descendant `fill`, `stroke`, `fill-opacity`, `stroke-opacity`, `stroke-width`, `stop-color`, and `color` from document CSS classes, inline styles, ancestor styles, and `var(--*)` custom properties while preserving `none`, `currentColor`, and `url(#...)` paint servers.
- Paint and hit-test nested `position: relative` and `position: absolute` elements above earlier `position: absolute` siblings per CSS 2.2 Appendix E stacking order while respecting stacking context, scroll, and overflow barriers.
