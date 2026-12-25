---
'@bake-native/core': patch
---

macOS and Windows: a view with `overflow: hidden` that lies on a part of a device pixel no longer cuts the last pixel off its content. A border on the right or bottom edge of such a child was missing.
