---
'@bake-native/core': patch
---

Android: a line that is up to 1/64 device pixel wider than its box stays whole, and a wider one breaks, as in Chromium. A text of one line stayed whole up to 0.05 dp.
