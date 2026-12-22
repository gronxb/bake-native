---
'@bake-native/core': patch
---

In release builds of React apps on iOS, Android, macOS and Windows, `style={[styles.box, { transform: 'scale(2)' }]}` lost the transform. It is applied now. A value that native cannot store directly, such as `width: '5vmin'`, is no longer ignored in favor of the `StyleSheet` value either.
