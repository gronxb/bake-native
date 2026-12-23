---
'@bake-native/core': minor
'@bake-native/react': minor
---

React: the `style` of a `Text` takes `whiteSpace` (`normal`, `nowrap`, `pre`, `pre-wrap` or `pre-line`), as Octane and plain JavaScript do. A checked build threw for it, and a release build left it out without a word.
