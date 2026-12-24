---
"@bake-native/core": patch
---

Android: events of native modules, and the "entered" and "popped" messages of a screen stack, reach a root that is not in a window yet. They no longer wait until the root is attached.
