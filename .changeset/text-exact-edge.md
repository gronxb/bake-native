---
"@bake-native/core": patch
---

Android and iOS draw text from the exact edge of its box, as Chromium does. The box starts and ends on whole device pixels. When its exact edge lies between two pixels, or its height is not a whole number of pixels, the text was drawn up to one pixel too low.
