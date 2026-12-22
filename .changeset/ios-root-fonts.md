---
'@bake-native/core': patch
---

iOS: each root view measures and draws with the fonts of its own bundle. Before, all roots used the fonts of the bundle that loaded last. A bundle's fonts are freed with its last root.

The fonts of a bundle are no longer registered for the whole app: `UIFont(name:)` and `Font.custom` in your own native code do not find them. Add a font that native code uses to the app and to `UIAppFonts`.
