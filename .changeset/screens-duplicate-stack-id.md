---
"@bake-native/screens": patch
---

In development, two mounted `ScreenStack`s with the same `stackId`, or both without one, now log an error. On iOS and Android they took each other's screens away without a word.
