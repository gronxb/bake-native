---
'@bake-native/core': patch
---

A `line-through` has the thickness and the place that browsers give it, on iOS, Android, macOS and Windows. The thickness grows with the font size: 4 px for a 40 px text, where macOS and Windows drew 1 px before. On iOS a text that ends in an ellipsis now shows its line too. Text that the system lays out keeps the system's line for now: right-to-left and justified text on Android, justified text on iOS, and text with several styles on both.
