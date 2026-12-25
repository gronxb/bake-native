---
"@bake-native/screens": patch
---

In development, two mounted `ScreenStack`s with the same `stackId` now log an error that names the id. On iOS and Android they took each other's screens away without a word.
