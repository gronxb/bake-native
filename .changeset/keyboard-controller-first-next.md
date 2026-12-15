---
'@bake-native/core': patch
---

Fix the first `KeyboardController.setFocusTo('next')` after launch doing nothing when a button press had already moved focus off the text field.
