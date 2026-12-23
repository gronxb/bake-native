---
"@bake-native/compiler": minor
"@bake-native/core": minor
"@bake-native/octane": minor
"@bake-native/react": minor
"bake-native": minor
---

Text inside an SVG in your app code now stops the build with a clear error on every platform, instead of being drawn differently or not at all. Place `Text` over the SVG for labels. The `svg-text` tag is gone. SVG text elements that plain JavaScript creates at run time are an error on native in development. A release build leaves them out, draws the rest and writes one console error per tag. In development, an SVG loaded at run time that contains text gives one warning.
