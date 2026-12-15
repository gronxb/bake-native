---
'@bake-native/core': patch
'@bake-native/react': patch
'@bake-native/octane': patch
---

`TextInput` on the web no longer submits on the Enter that ends an IME word (Korean, Japanese, Chinese). Octane's `TextInput` now runs `onSubmitEditing` on the web, passes it `{ nativeEvent: { text } }` as React does, and forwards `readOnly`, `autoFocus`, `placeholderTextColor`, `numberOfLines` and `onChange`.
