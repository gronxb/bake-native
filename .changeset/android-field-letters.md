---
"@bake-native/core": patch
---

On Android the letters of a text field stand at the same places as in a `<Text>` and in Chromium. Android rounded the width of each letter to whole pixels, so a line in a field was too wide or too narrow, most in Korean.
