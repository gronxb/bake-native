---
'@bake-native/core': patch
---

**A `ScrollView` in a `KeyboardStickyView` moves with it.** On native, a positioned box in a view that follows the keyboard stayed where it was when the keyboard opened. In a `KeyboardStickyView`, a `KeyboardToolbar` and a `KeyboardAvoidingView` with `behavior="position"` it now moves with the view, which is a stacking context, open or closed, as with `will-change: transform`: a `z-index` in it counts only in it. In a `KeyboardAvoidingView` with `padding` or `height` and in a `KeyboardAwareScrollView` it no longer stays behind while the keyboard moves.
