---
'@bake-native/core': patch
---

On iOS, the letters of a text that are higher than its `line-height` show again when `overflow` changes from `hidden` to `visible`. They stayed cut before until the text changed.
