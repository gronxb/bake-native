---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** A `Picker` of `@bake-native/react/ui` or `@bake-native/octane/ui` with a `class` inside a `Host` throws on iOS when it is drawn. SwiftUI draws that picker, and the class did nothing without a word. Remove the class, or take the `Picker` outside the `Host`, where the class works. If the picker is in the first frame of a baked screen, the error stops the build; otherwise it happens in the running app. The type of React's `Picker` has `class` now, as Octane's does.
