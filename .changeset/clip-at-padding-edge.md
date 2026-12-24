---
'@bake-native/core': patch
---

A box with `overflow: hidden` or a `ScrollView` keeps the touches on its own border, as in a browser. Before, a child that reaches under the border got them.
