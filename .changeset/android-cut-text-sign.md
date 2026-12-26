---
"@bake-native/core": patch
---

On Android, a cut text ends in the sign that Chromium draws: three full stops when the first font of `font-family` that has a space has no "…". The sign no longer changes its font with the letter before it, and it takes no `letter-spacing`.
