---
"@bake-native/core": minor
"@bake-native/compiler": minor
"bake-native": minor
---

**Breaking change.** Native builds now reject `visualViewport`. Use `useKeyboardState()` to read the keyboard height, `KeyboardController` to manage focus, and `KeyboardAvoidingView` or `KeyboardAwareScrollView` to move content. Web builds keep the browser's `window.visualViewport`.

Native TypeScript definitions no longer expose CSSOM geometry measurements on element handles. Use `onLayout` for layout measurements. For a position in the window, use `ref.measureInWindow(callback)` on a `View`, `Text` or `Pressable`.
