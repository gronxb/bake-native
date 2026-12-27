---
"bake-native": minor
"@bake-native/core": minor
---

**Breaking change.** The build now reports CSS that native targets silently ignored on inline SVG.

- Move `stroke-dasharray` and `stroke-dashoffset` from CSS to the shape's SVG attributes, such as `<path strokeDasharray="4 2" strokeDashoffset="1" />`.
- Remove transitions such as `transition: fill 1s` or `transition-property: fill, stroke`. On native targets these paints change at once. To fade the whole icon, transition `opacity` on a wrapping `View`.
- Lists that include an animated property or `all` can still name `fill`, `stroke`, `stroke-dasharray` and `stroke-dashoffset`. Those entries have no effect on native targets. Tailwind's `transition-colors` still works.

Native targets now apply CSS `opacity` and `display: none` to individual shapes and groups inside inline SVG. Check any rules that previously left those shapes visible.
