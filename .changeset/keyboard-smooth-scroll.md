---
"@bake-native/core": patch
---

On iOS and Android, `KeyboardAwareScrollView` now moves the focused field with the keyboard as it opens and closes. This prevents the field from jumping into view at the end of the animation.
