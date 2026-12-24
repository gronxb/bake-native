---
"@bake-native/core": patch
---

On Android a name given to `BakeNativeRootView.registerFont` is found in `font-family` like a font of the bundle, on every Android version. Before, Android 9 drew such a text in the system font. Text that is already on screen is measured and drawn again when the app registers a font or changes the default one.
