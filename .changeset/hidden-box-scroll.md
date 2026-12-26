---
"@bake-native/core": patch
---

`scrollTo` does nothing on a box that is hidden (`display: none` on it or around it) or that does not scroll at that moment, as in a browser. An app that scrolled a hidden box before it showed it now has to scroll after the box is shown. A box that is hidden and shown again, or that gets `overflow: auto` back, stands where it was before. On iOS and Android the second case started at the top again.
