---
"@bake-native/core": patch
---

Giving a part of a text another color no longer moves its letters or its line breaks on iOS, Android, macOS and Windows. The two letters at the edge of the color, such as "A" and a red "V", keep their kerning, as in browsers. Letters that a font joins into one sign ("fi") are still drawn as two there, and a paragraph with an Arabic word that has a color inside is laid out as before.

An empty text between two others in a right-to-left paragraph no longer changes their order on native targets.
