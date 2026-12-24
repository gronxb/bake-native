---
"@bake-native/core": patch
---

Text in a box that is narrower than its longest word, also in a box without any width, breaks between words only, as in Chromium. The word that does not fit is drawn outside the box unless `overflow` clips it. Before, the text stayed on one line or was cut inside the word, and in a box without width it was not drawn.
