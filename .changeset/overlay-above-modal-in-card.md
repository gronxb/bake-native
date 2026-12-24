---
'@bake-native/core': patch
---

In a root embedded in a native page, an `<Overlay>` opened above a `<Modal>` now covers the window with the modal on iOS, Android, macOS and Windows. It used to be placed and sized in the card. An overlay without a modal below it stays in the card.

When a layer closes, the focus goes back through the layers that opened it, and focus in another open layer does not move. On Android, a field in the overlay keeps its focus when the modal below it closes, and the overlay is back in the card at once.
