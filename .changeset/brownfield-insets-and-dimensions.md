---
"@bake-native/core": minor
"bake-native": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Separate `Dimensions.get('screen')` from `Dimensions.get('window')` across web, iOS, Android, and desktop hosts, and fix embedded root safe-area clipping, explicit `setSafeAreaInsets` overrides, parent scroll inset updates, and layout-deferred first-screen loading across iOS, Android, and packaged micro-native apps.

- **Before:** `Dimensions.get('screen')` returned the same root viewport object as `Dimensions.get('window')`.
- **After:** `Dimensions.get('screen')` returns the physical device screen dimensions while `Dimensions.get('window')` stays the root's page area matching `100vw × 100vh`.
