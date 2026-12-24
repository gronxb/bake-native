---
"@bake-native/core": patch
---

Android: a `transform` that moves, scales or rotates a view no longer creates a short-lived object. A transform animation made one for each view in each frame.
