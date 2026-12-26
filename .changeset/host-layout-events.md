---
"@bake-native/core": patch
---

Call `onLayout` when the host itself changes a box, for example when an image has loaded or a full-screen `<Modal>` gets the window's size. On iOS, Android, macOS and Windows it was called only after the next change from JavaScript. While a transition changes a box's size, `onLayout` is now called in every frame there. A listener that does much work should wait for `onTransitionEnd`.
