---
"@bake-native/octane": patch
---

The `ref` of an Octane `TextInput` is the field on every platform, with `focus()` and `blur()`, as the docs say and as in React. It stayed `null` before, and its type refused the prop.
