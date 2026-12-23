---
"@bake-native/compiler": minor
"@bake-native/core": minor
"@bake-native/octane": minor
"@bake-native/react": minor
"bake-native": minor
---

Text inside an SVG now stops the build with a clear error on every platform, instead of being drawn differently or not at all. Place `Text` over the SVG for labels. In development, an SVG loaded at run time that contains text gives one warning.
