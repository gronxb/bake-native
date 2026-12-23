---
"@bake-native/core": minor
"@bake-native/compiler": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"bake-native": minor
---

**Breaking change.** Native document listeners now support only `visibilitychange`. Replace document `pointerdown` listeners for dismissal with `onPressOutside` on a blocking Modal or Overlay. Use `onRequestClose` for Back or Escape and update `visible` to close the layer.
