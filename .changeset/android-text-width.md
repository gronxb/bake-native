---
"@bake-native/core": patch
---

On Android, a text without other elements inside is as wide as in Chromium. It was up to 0.08 device pixels too narrow, because Android rounds the width of each letter.
