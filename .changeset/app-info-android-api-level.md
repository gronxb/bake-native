---
"@bake-native/core": patch
"@bake-native/codegen": patch
---

Expose Android's SDK level through `AppInfo.androidApiLevel` while preserving the release string in `osVersion`. Native specs can use `nullIfMissing` for nullable constants that older hosts lack.
