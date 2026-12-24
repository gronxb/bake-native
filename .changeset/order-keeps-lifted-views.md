---
"@bake-native/core": patch
---

iOS and Android: a changed `order` no longer ends the press, the focus or the scrolling of a positioned box inside the element that moves.

iOS, Android, macOS and Windows: when the last changed `order` in a flex or grid box goes back to 0, for example after a media query ends, its children go back to their places in document order. Before, they stayed in the old order.

iOS, Android, macOS and Windows: `order` also decides which of two overlapping positioned boxes is on top when the flex box that uses the `order` is not the box that paints them, for example with `position: fixed` boxes in a `ScrollView`. The `order` of an absolutely positioned or fixed box itself no longer changes what is on top, as in a browser.
