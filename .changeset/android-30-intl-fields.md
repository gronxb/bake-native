---
'@bake-native/core': patch
---

Fix `Intl.NumberFormat` crashing on Android 11 when a formatted number contains text such as a compact suffix.
