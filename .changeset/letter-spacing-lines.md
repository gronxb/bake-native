---
"@bake-native/core": patch
---

A text with `letter-spacing` that needs more than one line now gets a box for the lines that Chromium makes, also with a font of the app and with a negative spacing. Before, the box of a longer text was often too high, and with a font of the app or a negative spacing it was too low.
