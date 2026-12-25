---
"@bake-native/core": patch
---

On native targets, `em`, `ch`, `ex` and percentages of the font size in a class now count from the inline `font-size` of the same element, as in a browser. Before, `padding: 1em` in a class with `style={{ fontSize: 20 }}` was 16px and not 20px. This covers lengths of the box, `line-height`, `letter-spacing`, `calc()` and CSS variables. A `font-size` with `!important` in a class now wins over the inline size. An inline `font-size` in `em` or `%` on a monospace element now counts from the 13px of that family. Boxes and lines on pages that use both get a new size.
