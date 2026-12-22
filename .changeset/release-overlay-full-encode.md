---
'@bake-native/core': patch
---

Fixes a `transform` or other value being ignored in release builds when it overrides a `StyleSheet` style, for example `style={[styles.card, pressed && { transform: 'scale(0.98)' }]}`.
