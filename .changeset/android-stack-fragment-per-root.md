---
"@bake-native/core": patch
---

Android: `destroy()` now removes the screens and tabs that a root has pushed, also after the activity saved its state or while the host runs a Fragment transaction. Each root keeps them in a Fragment of its own, so two roots in one activity no longer mix their screens.
