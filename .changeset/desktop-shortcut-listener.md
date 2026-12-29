---
"@bake-native/core": minor
---

Use `Keyboard.addKeyListener('keydown', handler)` or `Keyboard.addKeyListener('keyup', handler)` for window shortcuts on web, macOS and Windows even when no field is focused. Pass `{ capture: true }` as the third argument to run before a focused field. Call `remove()` on the subscription to stop listening.
