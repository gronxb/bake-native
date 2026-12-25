---
"@bake-native/screens": minor
"@bake-native/core": minor
---

A screen of a `ScreenStack` can stay when the user goes back with unsaved text. Set `preventDismiss` on its entry in `screens`: the swipe, the system back and the back button of the native header leave the screen alone on iOS and Android, and each try calls the new `onDismissPrevented(key)`. Build the native app again to get it.
