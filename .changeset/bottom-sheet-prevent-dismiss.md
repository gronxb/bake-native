---
"@bake-native/core": minor
"@bake-native/compiler": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

`BottomSheet` of `@bake-native/react/ui` and `@bake-native/octane/ui` has a new prop, `preventDismiss`. While it is true, a pull, Back, Escape and a press outside leave the sheet open, so text that is not saved stays. `onIsPresentedChange` isn't called for these attempts, and there is no other event for them. Give the sheet its own button that sets `isPresented` to `false`. A sheet without the prop works as before.
