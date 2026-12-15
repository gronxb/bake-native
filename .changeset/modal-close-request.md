---
'@bake-native/core': patch
---

An open `Modal` now gets Android's Back, the Escape key and VoiceOver's escape as `onRequestClose`. It stays open until the app hides it, as in React Native.
