---
"@bake-native/core": patch
---

Android: `BakeViewHost.invokeViewCommand`, called from Kotlin with the ID of a removed node, no longer reaches a newer node that uses the same slot.
