---
"@bake-native/core": patch
---

A text with a text inside is drawn with the lines that its box was made for. iOS and Android could break it into more lines, which stood below the box, and left out its `text-shadow`.

Where the text inside starts or ends within a joined word, as in Arabic, iOS and Android still break the lines. The letters join over the edge of a color; on Android they did not. A box that takes its width from such a word has room for it: it was measured in parts, and iOS cut it off.
