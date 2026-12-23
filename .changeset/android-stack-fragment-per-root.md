---
"@bake-native/core": patch
---

Android: `destroy()` now removes the screens and tabs that a root has pushed, also after the activity saved its state or while the host runs a Fragment transaction. Each root keeps them in a Fragment of its own, so two roots in one activity no longer mix their screens.

If a root with a screen stack is inside one of your Fragments, add `setPrimaryNavigationFragment(fragment)` to the transaction that adds that Fragment, and to each Fragment around it. AndroidX previews a Back swipe only in primary navigation fragments, so without this line Back still closes the screen, but the swipe has no preview any more.

A `replace` that plays as a pop now takes the motion of both screens from the screen that leaves. After a `zoom`, the new screen stands still under the old one, which fades out. Before, the new screen could slide in too late and leave an empty page for a moment.
