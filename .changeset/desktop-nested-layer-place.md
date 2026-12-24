---
'@bake-native/core': patch
---

On macOS and Windows, a screen reader finds a `<Modal>` or `<Overlay>` that is inside another `<Modal>` where the window shows it. Its reported position was too high by the height of the title bar.
