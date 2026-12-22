---
"@bake-native/core": major
"@bake-native/compiler": major
"@bake-native/react": major
"@bake-native/octane": major
"bake-native": major
---

Native document listeners now support only `visibilitychange`. Replace document `pointerdown` listeners for dismissal with `onPressOutside` on a blocking Modal or Overlay. Use `onRequestClose` for Back or Escape and update `visible` to close the layer.
