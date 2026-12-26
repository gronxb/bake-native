---
"@bake-native/core": patch
---

`getBoundingClientRect()` of a `Text` with `position: sticky` tells the place where it is drawn after the text moved into another `Text`. Before, it could stay at the edge of the scroller.
