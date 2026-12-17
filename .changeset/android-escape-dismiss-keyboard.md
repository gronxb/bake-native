---
'@bake-native/core': patch
---

Dismiss the Android soft keyboard when `KEYCODE_ESCAPE` is unhandled by a focused `BakeTextInput` (such as Gboard's numeric keypad under `inputMode="numeric"`).
