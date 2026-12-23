---
"@bake-native/core": patch
---

iOS: a value the app sets while the user is still typing a Korean, Japanese or Chinese syllable no longer sends one more `input` with the old text, and no `compositionend`.
