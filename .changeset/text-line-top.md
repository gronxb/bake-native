---
"@bake-native/core": patch
---

On Android, one line of text in a box that is higher than the line is drawn at the top of the box, as CSS does. It was drawn in the middle. A `<Text>` that a row stretches, or one with its own `height`, is such a box: center it with `align-items: center`.
