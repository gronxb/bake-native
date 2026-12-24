---
"@bake-native/core": patch
---

On Android each character takes the first font of `font-family` that has it, as in CSS and on the other platforms. Before, the first family that the app declares drew the whole text, and a font named after it was used only by chance.
