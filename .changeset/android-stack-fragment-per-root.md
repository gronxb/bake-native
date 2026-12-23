---
"@bake-native/core": patch
---

Android: `destroy()` now removes the screens and tabs that a root has pushed, also after the activity saved its state or while the host runs a Fragment transaction. Each root keeps them in a Fragment of its own, so two roots in one activity no longer mix their screens.

If a root with a screen stack is inside one of your Fragments, add `setPrimaryNavigationFragment(fragment)` to the transaction that adds that Fragment, and to each Fragment around it. AndroidX previews a Back swipe only in primary navigation fragments, so without this line Back still closes the screen, but the swipe has no preview any more.
