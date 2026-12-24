---
'@bake-native/core': patch
---

iOS, Android, macOS and Windows: the lines of a multi-line `<TextInput>` are its CSS `line-height` apart, as in browsers. Before, each platform used a height of its own, so the text and the caret did not fit the box. The text stands in the middle of its line. `line-height: normal` is drawn as before.
