---
'@bake-native/core': patch
---

macOS and Windows: a multi-line `<TextInput>` breaks lines that are wider than the field, as in browsers. Before, the text ran out of the field sideways, and a field with `field-sizing: content` was as high as wrapped text all the same. The caret, a click, Up, Down, Home, End, the selection and the input method's window go by the drawn lines. `white-space: nowrap` and `pre` still scroll sideways. A text field is now drawn in its own `font-family`, `font-style` and `font-variant-numeric` too.
