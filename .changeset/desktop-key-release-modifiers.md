---
"@bake-native/core": patch
---

On macOS and Windows, `onKeyUp` now reports which modifier keys are still held when a key is released. For example, releasing a number while holding Ctrl keeps `ctrlKey` true.
