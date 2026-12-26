---
'@bake-native/core': patch
---

On iOS, a text with more lines than its box is high now shows the lines below the box, as in a browser. Before, only the lines inside the box were drawn when the box had a fixed width and height. `overflow: hidden` still cuts them, and `line-clamp` still ends the text.
