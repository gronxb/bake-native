---
'@bake-native/core': patch
---

A box with `overflow: hidden` or a `ScrollView` keeps the touches on its own border, as in a browser. Before, a child that reaches under the border got them.

iOS no longer draws such a child in the border. The support list names the boxes where it still does.
