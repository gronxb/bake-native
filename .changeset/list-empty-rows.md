---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/octane': patch
---

A row of a `List` with `estimatedItemHeight` that renders nothing takes no space, on every target. Before, it kept the estimated height, so a closed section left a gap. Rows that open again get their height back, also when they were not rendered: give the list a new item for them.
