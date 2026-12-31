---
'@bake-native/core': minor
---

**Breaking change.** On iOS, each root view measures and draws with the fonts of its own bundle. Before, all roots used the fonts of the bundle that loaded last. A bundle's fonts are freed with its last root.

Two things change for apps:

- The fonts of a bundle are no longer registered for the whole app, so `UIFont(name:)` and `Font.custom` in your own native code do not find them. Ask the root instead: `root.font(family: "Brand", size: 16, weight: .bold)`. It takes a PostScript name such as `Brand-Bold` too, when that is a font file of its own. For a variable font, use the family and `weight`. A family without a bold face returns its closest face, not `nil`. In SwiftUI, turn the result into a font with `Font(uiFont as CTFont)`. A native view finds its root with `BakeNativeRootView.root(of: self)`. For code without a root, add the font file to the app and to `UIAppFonts`.
- `setDefaultFontFamily("Brand")` uses the Brand font of the root's own bundle. Pass the family name inside the font file, not the `@font-face` name. A root whose bundle does not have it now gets the system's font, even when another bundle has it. Ship the font in each bundle, or add it to the app and to `UIAppFonts`.

SwiftUI text in a `Host` finds a font by its `@font-face` name too, and `weight`, `bold()` and `italic()` pick the bundle's matching face. In SwiftUI text, a weight and `bold()` combine as in plain SwiftUI. An installed font without a `weight` of its own now follows a weight or `bold()` around it. Before, it was always regular.
