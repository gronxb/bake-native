---
"@bake-native/core": patch
---

On iOS, Android, macOS and Windows, a percentage `width` or `padding` inside an `inline-block` in a text counts from that box, as in Chromium. Before, it counted from the text around it.
