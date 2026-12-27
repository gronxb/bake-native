---
'@bake-native/core': patch
---

On iOS, a text with more lines than its box is high now shows the lines below the box, as in a browser. Before, only the lines inside the box were drawn when the box had a fixed width and height. `overflow: hidden` still cuts them, and `line-clamp` still ends the text. The lines below the box are still missing when the box is 0 high, when `overflow-x` is `clip`, when the text is justified, and when the box has a gradient, a background image or corners that cut its content.
