---
"@bake-native/core": patch
---

Android and iOS draw text with a painted inline box, text that ends in "…" and text in a box narrower than a word from the exact edge of its box, as Chromium does. Before, a line of such a text could be one device pixel too high or too low.
