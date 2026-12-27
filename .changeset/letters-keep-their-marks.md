---
"@bake-native/core": patch
---

A letter keeps its vowel signs and marks where a line breaks or is cut, in every script of Unicode 17. Before, the signs of Tamil, Telugu, Kannada and other scripts, and the Thai "ำ", could be separated from their letter. `word-break` looks at the letter under a mark, as in Chromium: `break-all` can break behind a decomposed "é", and `keep-all` keeps "が" beside another kana.
