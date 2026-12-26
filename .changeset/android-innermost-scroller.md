---
"@bake-native/core": patch
---

Android: a finger now moves the innermost scroller that can still move. Before, a page that could scroll by even a few pixels kept the drag, so a `List` or a text field with several lines inside it did not scroll. The same goes for a scroller inside a row of a `List`. At the end of the inner one, the next drag moves the one around it, as in a browser.
