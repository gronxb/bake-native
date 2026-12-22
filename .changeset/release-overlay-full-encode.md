---
'@bake-native/core': patch
---

A pressed style that only sets a string `transform`, as in `style={[styles.card, pressed && { transform: 'scale(0.98)' }]}`, did nothing in release builds with React on iOS, Android, macOS and Windows. It is applied now. Only builds of `main` after 0.12.0 had this fault, no published version. A value that native cannot store directly, such as `width: '5vmin'`, no longer leaves the `StyleSheet` value in place either. That fault is in all versions from 0.1.0 to 0.12.0.
