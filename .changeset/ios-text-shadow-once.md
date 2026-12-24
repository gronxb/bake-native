---
"@bake-native/core": patch
---

iOS paints a text with a `text-shadow` once, as Chromium does. The text was painted again for every shadow, so a half-transparent text was too dark, its shadow was too weak, and the edges of an opaque text were too heavy.
