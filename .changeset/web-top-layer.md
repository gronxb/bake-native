---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"bake-native": patch
---

Web: an open `<Modal>` or `<Overlay>` is above the whole page, as on the other platforms. The `opacity`, `transform`, `filter`, `overflow` and `zIndex` of its parents no longer fade it, clip it or let clicks through to other content. This needs Chrome 114, Firefox 125 or Safari 17.4; older versions of Chrome and Firefox keep the behavior they had, and layers still need Safari 17.4 or later. An open layer now also covers a toast that the page around the app draws.

Web: when a modal and another modal inside it open in one change, the inner one is on top, has the focus and gets Escape. Before, Escape closed the outer one. A layer with a lower `level` than the modal it is inside is now under that modal, as on the other platforms.

Web: content that mounts while a modal is open is hidden from the keyboard and screen readers until the modal closes. The error screen of `bake dev` stays above open layers.
