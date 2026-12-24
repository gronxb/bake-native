---
"@bake-native/core": patch
---

Send `onBlur` on iOS when a `TextInput` is hidden in its own `onFocus`. A single-line field lost the focus there without telling the app.
