---
"@bake-native/core": patch
---

macOS and Windows: text behind an element with `backdrop-filter: blur()` keeps the lines it has on the page. Before, the blurred copy broke the text again. On Windows, a title with a negative `letter-spacing` could take two lines behind a header and one line on the page. On macOS, only text in a custom font that is up to 8 px wider than its box could break differently. Text with other text or icons inside is now blurred with the colors, sizes and places of its parts.
