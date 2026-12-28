---
"@bake-native/core": patch
---

On macOS and Windows, pressing Enter in a multiline text field inserts a line break even when a parent listens for key presses. A handler can still call `preventDefault()` to cancel it. Keydown events now report whether the key is repeating.
