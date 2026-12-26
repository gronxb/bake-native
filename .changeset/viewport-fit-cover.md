---
"bake-native": minor
"@bake-native/core": minor
---

An app can draw behind the status bar. Set `viewportFit: 'cover'` in `bake.config.ts` and pad the content with `env(safe-area-inset-*)`. The app's own page then fills the screen on iOS and on Android 11 and newer, and the web page gets `viewport-fit=cover`. Without the key nothing changes. A screen inside another app does not change either: its host decides with `ignoresSafeArea`.
