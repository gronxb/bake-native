---
'@bake-native/core': patch
---

The universal `TextInput` looks the same on every target: no background of its own, and the text color and font of the place it is in. On native targets it was white with black text, also in the dark theme, and it ignored the font of your app. Your own class and `style` still win.
