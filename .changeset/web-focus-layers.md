---
"@bake-native/core": patch
---

Web: a text field in an `<Overlay>` above an open `<Modal>` can be typed in, and Tab goes through both. When several modals close at once, or an `<Overlay>` closes with the focus in it, the focus goes back to the control that opened it.
