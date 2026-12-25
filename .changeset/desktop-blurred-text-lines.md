---
"@bake-native/core": patch
---

macOS and Windows: text behind an element with `backdrop-filter: blur()` keeps the lines it has on the page. Before, the blurred copy broke the text again, so a title with a negative `letter-spacing` could take two lines behind a header and one line on the page. Text with other text or icons inside is now blurred with the colors, sizes and places of its parts.
