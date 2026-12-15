---
'@bake-native/core': patch
---

`Dimensions` and `PixelRatio` no longer report float32 noise on Android: a 1080px-wide screen at 2.625x is `1080 / 2.625` wide, not `411.4285583496094`.
