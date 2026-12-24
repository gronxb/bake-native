---
"@bake-native/core": patch
---

On macOS and Windows, a screen reader no longer reaches the page behind an open `<Modal>`, or an `<Overlay>` below it, as on the web. Changes in an `aria-live` region of that page are not announced while the modal is open, nor when it closes.
