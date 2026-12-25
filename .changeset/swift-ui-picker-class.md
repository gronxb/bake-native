---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** A `Picker` of `@bake-native/react/ui` or `@bake-native/octane/ui` with a `class` inside a `Host` throws on iOS when it is drawn. SwiftUI draws that picker, and the class did nothing without a word. Remove the class, or take the `Picker` outside the `Host`, where the class works. The build does not refuse it.
