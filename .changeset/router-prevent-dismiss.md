---
"@bake-native/react-router": minor
"@bake-native/octane-router": minor
"@bake-native/router-core": minor
---

A screen of the router can stay when the user goes back with unsaved text. Call `usePreventDismiss(when, onPrevented)` in the screen: while `when` is true, a native back on iOS and Android leaves the screen alone, and each try calls `onPrevented`. `router.back()` still removes it.
