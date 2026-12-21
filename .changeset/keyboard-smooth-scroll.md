---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

On iOS and Android, `KeyboardAwareScrollView` moves the focused field with the keyboard and scrolls back up when you select a previous field above the visible area. `KeyboardToolbar` now slides into view with the keyboard so it no longer covers fields as the keyboard starts to open.
