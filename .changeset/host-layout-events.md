---
"@bake-native/core": patch
---

macOS and Windows: call `onLayout` when the host itself changes a box, for example when an image has loaded or a full-screen `<Modal>` gets the window's size. It was called only after the next change from JavaScript.
