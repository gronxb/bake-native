---
'@bake-native/core': patch
---

A text of several styles, and one with `letter-spacing` that the core measures, breaks as in Chromium on a screen with more than one device pixel per CSS pixel: a line that is 1/64 device pixel wider than its box stays, and one that is 2/64 wider breaks. The step was 1/64 CSS pixel for the first, and the second had none.
