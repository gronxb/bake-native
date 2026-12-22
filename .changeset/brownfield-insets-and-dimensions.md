---
"@bake-native/core": minor
"bake-native": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Separate `Dimensions.get('screen')` from `Dimensions.get('window')` across web, iOS, Android, and desktop hosts so embedded roots report the root's page area for `'window'` and the physical device display for `'screen'`. Fix embedded root safe-area clipping, explicit `setSafeAreaInsets` overrides, parent scroll inset updates, and layout-deferred first-screen loading across iOS, Android, and packaged micro-native apps.
