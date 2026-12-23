---
"@bake-native/core": minor
---

The default font of an app draws each `font-weight` with the file a browser would pick from the same family. Before, iOS ignored the weight, Android 9 used only the first file, and Android 10 and later, macOS and Windows took a regular file for some weights just above 500.

The C ABI has a new function, `bake_native_match_font_faces`, and a new struct, `BakeNativeFontFace`. Nothing else in the ABI changed.
