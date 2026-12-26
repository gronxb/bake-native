---
"@bake-native/core": patch
---

A new text in a box with a fixed width and height now changes how far you can scroll when the text runs out of its box, also in a box that scrolls itself. Before, the scroll range and the limit of a sticky box stayed those of the old text. A text that ends inside the box around it still costs no layout and no measurement.

A text that is centered in a flex box of fixed size, such as a badge, stays centered when its words change.
