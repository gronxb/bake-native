---
'@bake-native/core': patch
---

A box with `overflow: hidden` or a `ScrollView` keeps the touches on its own border, as in a browser. Before, a child that reaches under the border got them. A child under the curved part of a round corner still gets them.

iOS no longer draws children in the border of such a box. The support list names the boxes where it still does.
