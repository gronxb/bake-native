---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"bake-native": minor
---

**Breaking change.** On the web, an open `<Modal>` or `<Overlay>` is now above the whole page, as on iOS, Android, macOS and Windows. The `opacity`, `transform`, `filter`, `overflow` and `zIndex` of its parents no longer fade it, move it, clip it or let clicks through to other content.

What can change in your app:

- A toast or another element that the page draws outside the app is now below an open layer, whatever its `z-index` is. Show it from the app instead, in an `<Overlay>` with a higher `level`.
- When a modal and another modal inside it open in one change, the inner one is on top, has the focus and gets Escape. Before, Escape closed the outer one.
- A layer with a lower `level` than the modal it is inside is now under that modal.
- Content that mounts while a modal is open is hidden from the keyboard and screen readers until the modal closes.

This needs Chrome 114, Firefox 125 or Safari 17.4. Older versions of Chrome and Firefox keep the place that the layer had before. The error screen of `bake dev` stays above open layers.
