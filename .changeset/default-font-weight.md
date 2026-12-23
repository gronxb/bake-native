---
"@bake-native/core": minor
---

**Breaking change.** The app's default font (`setDefaultFontFamily`) draws each `font-weight` with the file a browser would pick from the same family. Before, iOS ignored the weight, Android 9 used only the first file, and Android 10 and later, macOS and Windows took a regular file for some weights just above 500.

On Android and Windows, text of weight 600 and more is now emboldened when the family has no file of weight 600 or more, as in a browser. To keep the old look, set `font-weight: normal` on that text, or add a bold file to the family. An app that sets no default font looks as before.

The C ABI has a new function, `bake_native_match_font_faces`, and a new struct, `BakeNativeFontFace`. Nothing else in the ABI changed.
