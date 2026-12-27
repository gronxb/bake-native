---
"@bake-native/core": patch
---

On iOS, Android, macOS and Windows, a line of a text can break on both sides of an `inline-block` or `inline-flex` box, also where a word touches it, as in Chromium. Before, the word and the box went to the next line together. It does not break there inside `white-space: nowrap`.
