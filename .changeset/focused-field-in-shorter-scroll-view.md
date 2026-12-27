---
'@bake-native/core': patch
---

**A focused text field stays in view when its `ScrollView` gets shorter above the keyboard.** While the on-screen keyboard is shown, a plain `ScrollView` that `KeyboardAvoidingView` or your own layout makes shorter now scrolls as little as needed to show the whole field, on every native platform. Only a field that was visible is followed, and nothing scrolls back afterwards. Two limits: a field that is taller than the `ScrollView` is not followed on iOS, macOS and Windows, and a `ScrollView` that keeps its size behind the keyboard does not scroll. Use `KeyboardAwareScrollView` for that.
