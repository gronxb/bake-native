---
'@bake-native/core': patch
---

An underline and a `line-through` have the thickness and the place that browsers give them, on iOS, Android, macOS and Windows. A `line-through` grows with the font size: 4 px for a 40 px text, where macOS and Windows drew 1 px before. An underline starts on the same device pixel as in a browser, also on screens of 2x and 3x and with a `text-underline-offset`. On iOS a text that ends in an ellipsis now shows its `line-through` too. Some text keeps the system's lines for now: text with several styles on Android and iOS, justified text on iOS, and the `line-through` of right-to-left and justified text on Android.
