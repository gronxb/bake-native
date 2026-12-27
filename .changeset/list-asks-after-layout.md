---
"@bake-native/core": patch
---

A `List` on iOS no longer asks for too many slots when its rows get their heights in a commit. It counted the rows that were in view before the commit. Now it counts those of the next layout.
