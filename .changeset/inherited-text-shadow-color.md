---
"@bake-native/core": patch
---

On iOS, Android, macOS and Windows, a `text-shadow` without a color, or with `currentColor`, now has the color of each text that inherits it, as on the web. Before, every text got the color of the element that declares the shadow.
