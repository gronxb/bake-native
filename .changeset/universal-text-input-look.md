---
'@bake-native/core': patch
---

The universal `TextInput` looks the same on every target: no background of its own, and the text color and font of the place it is in. On native targets it was white with black text, also in the dark theme, and it ignored the font of your app. Your own `style` still wins, and so does a rule or a utility of your app that reaches the field, for the background, color, font and border.
