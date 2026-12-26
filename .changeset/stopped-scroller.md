---
"@bake-native/core": patch
---

A tap, `getBoundingClientRect()` and the accessibility tree find the content of a box where it is drawn after its `overflow` went from `auto` or `scroll` to `visible`. Before, they moved it by the old scroll offset. On desktop the content was also drawn there. The offset is back when the box scrolls again.
