---
"@bake-native/core": patch
---

A new text in a box with a fixed width and height now changes how far you can scroll when the text runs out of its box. Before, the scroll range and the limit of a sticky box stayed those of the old text. A text that ends inside the box around it still costs no layout and no measurement.
