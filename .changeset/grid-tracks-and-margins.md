---
'@bake-native/core': patch
---

On native platforms, more sizes now match Chromium. A grid without children keeps the size of its tracks and gaps. A grid that is as wide as its content no longer grows past its room because of `fr` columns, and a row that wraps around it is as wide as its room too. A box that is as high as its content now counts a margin that goes through a child with a `height`, and it takes a margin in percent from its own width.
