---
'@bake-native/core': patch
---

Native layout keeps every length in 1/64 of a device pixel, as Chromium does. Margins, paddings, sizes, gaps, aspect ratios and `line-height` factors no longer add up to a text one device pixel off, and a layout follows a window that moves to a screen with another scale.
