---
"@bake-native/core": patch
---

On iOS, a text in the system font or in the app's default font now has its exact `font-size`. Before, two sizes like 13.2px and 13.3px shared one font, so a text could get another width after a page with a near size, and a long line could lose its last word (#620).

`setDefaultFontFamily` now also changes the pages that are open: their texts and text fields take the new font and are laid out again.
