---
"@bake-native/react": patch
"@bake-native/octane": patch
---

`rows` of a multiline `TextInput` from `@bake-native/react/ui` and `@bake-native/octane/ui` now works on every target. On Android, macOS and Windows, and on iOS outside a `Host`, such a field was always two lines tall. A field with `rows={3}` or more gets taller there, and one with `rows={1}` gets shorter.
