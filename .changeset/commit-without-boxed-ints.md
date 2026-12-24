---
'@bake-native/core': patch
---

Android: a commit that moves a view, and each frame of an animation that does, no longer create two Java objects (32 bytes) to look for a full-screen layer.
