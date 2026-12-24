---
"@bake-native/core": patch
---

Android: a focused text field in a plain `<ScrollView>` stays visible when the keyboard makes the window shorter. That happens only with `adjustResize` in a window that is not edge-to-edge. Apps from `create-bake-app` use `adjustNothing`, so the field can still be behind the keyboard there; use `KeyboardAwareScrollView`. In every app, focusing a field or typing in it now scrolls a plain `<ScrollView>` when the caret is outside its box.
