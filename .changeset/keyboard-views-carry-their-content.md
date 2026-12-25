---
'@bake-native/core': patch
---

**A `ScrollView` in a `KeyboardStickyView` moves with it.** On native, a positioned box in a view that follows the keyboard (`KeyboardStickyView`, `KeyboardAvoidingView`, `KeyboardToolbar`, `KeyboardAwareScrollView`) stayed where it was when the keyboard opened. Such a view is now a stacking context, open or closed, as with `will-change: transform`. A `z-index` in it counts only in it.
