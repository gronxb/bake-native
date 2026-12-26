---
"@bake-native/core": patch
---

On Windows, words no longer overlap where a text changes its font in the middle, such as one word in another font in a sentence with the app's own font. The plain text before it was measured in the system font.

On iOS, Android and macOS, a text of several lines that has a taller font only in its first line is now less high. The lines of plain text below it took the height of the taller font.
