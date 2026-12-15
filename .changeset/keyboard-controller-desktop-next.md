---
'@bake-native/core': patch
---

`KeyboardController.setFocusTo('next')` moves on from the field it last focused on macOS and Windows. A second Next used to focus the same field again.
