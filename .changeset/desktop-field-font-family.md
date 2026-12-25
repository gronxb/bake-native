---
'@bake-native/core': patch
---

macOS and Windows: a `<TextInput>` draws its value and its placeholder with the fonts of its `font-family` list, `@font-face` fonts included, and in its `font-style`. Before, it used the default font of the window. The caret, a click and the input method's window follow the same font. On macOS a list with a name of the system (`system-ui`, `sans-serif`) before its first `@font-face` keeps the default font. A line wider than 2,000 px is drawn in several parts. On Windows a typed letter in a short field with a named font may take up to 0.5 ms longer than before; this limit was set after local numbers of 0.26 to 0.45 ms had been seen. When a font is registered after the first frame, a `<Text>`, its `text-shadow` and a `<TextInput>` are drawn again with it; before, a `<Text>` could keep the picture of the old font.
