---
'@bake-native/core': patch
---

On Android, a commit that changes the box of a text makes no Java objects for its font any more: the core asks for the metrics of each font once, until the fonts change. It asked twice for each text with a `line-height` that it laid out again.
