---
'@bake-native/core': patch
---

Native layout keeps every length in 1/64 of a device pixel, as Chromium does. Margins, paddings, sizes, gaps, aspect ratios and `line-height` factors no longer add up to a text one device pixel off, and a layout follows a window that moves to a screen with another scale.

In a `calc()` that has a percentage, the fixed part now ends at 262,144 device pixels, about 74,900 CSS pixels at a scale of 3.5. A longer one is used as that length.

A picture with an `aspect-ratio` of its own now has the right size in a column; it could be twice as wide, or a third as wide, as it should be.
A picture or an `<svg>` with `aspect-ratio: auto <ratio>` now takes its own ratio as soon as that is known, as in browsers. The written ratio was used even then.
