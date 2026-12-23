---
'@bake-native/core': minor
'@bake-native/react': minor
---

React: `style` takes `overflowX` and `overflowY` (`visible`, `hidden` or `scroll`), as Octane and plain JavaScript do. A checked build threw for them, and a release build left them out without a word.
