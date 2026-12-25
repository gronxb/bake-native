---
"bake-native": patch
---

Preserve inline text box padding, borders, rounded backgrounds, and run geometry across native hosts by inheriting ancestor font families/synthesis for anonymous inline runs and emitting shared `INLINE_BOX` and `INLINE_TEXT` paint commands from `bake-core` to GPUI, UIKit, and Android.
