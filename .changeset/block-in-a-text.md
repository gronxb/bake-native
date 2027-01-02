---
"@bake-native/core": patch
---

A part of a `<Text>` with `display: block` (Tailwind's `block`) starts on its own line on iOS, Android, macOS and Windows, as on the web. It was drawn in the line of the text around it. Its margins, padding, `width`, `height` and `text-align` count now, and `line-clamp` counts the lines in it. An `inline-block` that is longer than the line breaks at the width of the text, and no longer runs out of it. A screen with such a text can be higher than before. Limit: copied text has no line break at the edges of the block.
