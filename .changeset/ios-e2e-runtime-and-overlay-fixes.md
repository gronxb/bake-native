---
'@bake-native/core': patch
'@bake-native/react': patch
---

Allow native dialog/popover `cancel`, `close`, and `toggle` element events in `native-support.json`, and pass `pointerEvents: 'none'` on closing `vaul` `Drawer.Overlay` elements so exit animations do not block taps beneath the scrim.
