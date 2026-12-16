---
'@bake-native/octane': patch
---

A multiline `TextInput` no longer fails the native build. Its native textarea carried `readOnly`, which native targets reject (`attribute-readOnly`), so every Octane app with a multiline field failed `bake build` for iOS, Android, macOS and Windows. `readOnly` now reaches only the web textarea.
