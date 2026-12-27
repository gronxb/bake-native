---
'@bake-native/core': patch
---

On iOS, a text with `visibility: hidden` no longer shows its `text-shadow` when nothing in it is visible, as in a browser. Hidden words in a text that also has visible ones still show their shadow. A text with `color: transparent` keeps its shadow.
