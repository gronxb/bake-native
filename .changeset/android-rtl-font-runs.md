---
'@bake-native/core': patch
---

Android: right-to-left text is measured in its own direction, so it no longer wraps at its own width. A left-to-right line that starts with Hebrew or Arabic, or uses several bundled fonts, draws its words in the right order.
