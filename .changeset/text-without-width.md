---
"@bake-native/core": patch
---

Text in a box that is narrower than its longest word, also in a box without any width, breaks between words only, as in Chromium. The word that does not fit is drawn outside the box unless `overflow` clips it. Before, the text stayed on one line or was cut inside the word, and in a box without width it was not drawn. A word that is too wide for a `Text` with a fixed width and a fixed height is still cut inside the word on native targets. On iOS, a word that is wider than its box by one layout step, 1/64 of a device pixel, now stays on one line, as in Chromium. It took two.
