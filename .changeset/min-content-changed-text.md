---
"@bake-native/core": patch
---

An absolutely positioned text with `width: min-content` keeps its narrow width when its text changes. Before, it could become as wide as the whole text on one line.
