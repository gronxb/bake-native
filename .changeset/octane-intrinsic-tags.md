---
"@bake-native/octane": minor
"@bake-native/react": minor
"@bake-native/core": patch
"@bake-native/compiler": patch
"bake-native": patch
---

Use lowercase primitives in Octane, including `pressable` and `svg-text` inside SVG. Shared code rejects unsupported tags and primitive CSS type selectors. Both renderers export Slider, Svg and WebView from the root.
