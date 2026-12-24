---
"@bake-native/core": patch
---

iOS and Android: a changed `order` no longer ends the press, the focus or the scrolling of a positioned box inside the element that moves.

iOS, Android, macOS and Windows: when the last changed `order` in a flex or grid box goes back to 0, for example after a media query ends, its children go back to their places in document order. Before, they stayed in the old order.
