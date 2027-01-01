---
'@bake-native/core': patch
---

When the stylesheets, the height of the window or the safe area change, the host gets only the texts that changed for it. At a start, a restored screen with 1,000 texts no longer sends them all again when JavaScript registers its CSS. A text that stands in a box without an element of its own now follows a new font family, `font-synthesis` or `display: flex` of the box when a class changes it.
