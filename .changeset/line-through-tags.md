---
'@bake-native/core': patch
---

Allow `<s>`, `<strike>`, and `<del>` inline HTML tags in native builds and wire them to first-class `bake-core` text tags with UA `text-decoration: line-through` rendering across all five platforms.
