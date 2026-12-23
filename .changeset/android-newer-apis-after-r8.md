---
'@bake-native/core': patch
---

Keep every Android class newer than Android 9 in guarded classes that R8 leaves alone in an app that uses the AAR. R8 had moved a cast in front of a version check, which crashed text on Android 9.
