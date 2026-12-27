---
"bake-native": minor
"@bake-native/compiler": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** `class` and `className` on the `Slider` of `@bake-native/react/ui` and `@bake-native/octane/ui` are a build error on iOS. Inside a `Host`, SwiftUI draws that slider, and the class did nothing without a word. Use `style`, or `Slider` from `@bake-native/react` or `@bake-native/octane` outside a `Host`. The other targets take the class as before.
