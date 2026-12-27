---
'@bake-native/core': patch
---

On iOS, a text whose `line-height` is smaller than its letters is no longer cut at the top and the bottom when its box is as high as its lines. This holds for a text on several lines and for one with a word that is wider than the box. `overflow: hidden` still cuts it.
