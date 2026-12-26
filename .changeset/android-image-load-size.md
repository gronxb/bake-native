---
"@bake-native/core": patch
---

On Android, `event.target.naturalWidth` and `event.target.naturalHeight` in `onLoad` of an `<Image>` hold the size of the file in CSS px, as on the web. Before, both were 0.
