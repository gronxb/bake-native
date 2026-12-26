---
"@bake-native/core": patch
---

macOS: text with a background color no longer looks thinner when a parent has `opacity`. The edges of the letters now have the same strength as without `opacity`, as in Chromium. Behind a `backdrop-filter` blur the same now holds on Windows, and on macOS for the fonts of the app.
