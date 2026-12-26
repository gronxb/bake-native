---
"@bake-native/core": patch
---

A text with a text inside is drawn with the lines that its box was made for. iOS and Android could break it into more lines, which stood below the box, and left out its `text-shadow`.

Where the text inside starts or ends within a joined word, as in Arabic, iOS and Android still break the lines. The letters join over the edge of a color; on Android they did not. A box that takes its width from such a word has room for it: it was measured in parts, and iOS cut it off.

One limit on iOS: a paragraph that has both an Arabic word with a color inside it and a Latin pair such as "AV" split by a color gets a box that is too wide, by up to 5.7 px at a font size of 44 px. That is up to 2.7 px more than before. No text is cut, but a line can break early, and centered or right-aligned text is off by a part of it.
