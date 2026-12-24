---
"@bake-native/core": patch
---

On Android, a text is drawn with the lines it was laid out with. A text up to 3 dp wider than its box was drawn on one line, past the edge of the box, while the layout made room for two, and a text in a box of a fraction of a pixel could get one line more than the layout. A text that is cut with an ellipsis now gets it as soon as it does not fit.
