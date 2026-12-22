---
'@bake-native/core': patch
---

In release builds, apply a string `transform` that overrides a `StyleSheet` style, and stop keeping the old value when the new one needs CSS (`width: '5vmin'`) or is empty.
