---
"@bake-native/core": patch
---

On Android, `onLoad` and `onError` of an `<Image>` on the first screen also fire when the picture loaded or failed before JavaScript started. Before, that event was lost.
