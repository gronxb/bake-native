---
"@bake-native/core": minor
"@bake-native/compiler": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

`BottomSheet` of `@bake-native/react/ui` and `@bake-native/octane/ui` has a new prop, `preventDismiss`. While it is true, a pull, Back, Escape and a press outside leave the sheet open, so text that is not saved stays. The app closes the sheet with `isPresented`. A sheet without the prop works as before.
