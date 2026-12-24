---
"@bake-native/core": patch
---

Android: a color transition on a text no longer creates a bitmap for each new color. All texts now share one single-pixel bitmap.
