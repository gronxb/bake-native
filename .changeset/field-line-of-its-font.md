---
'@bake-native/core': patch
---

A one-line `<TextInput>` has the same line as an `<input>` in Chromium. With a `height` in px or percent it takes the normal line of its font and leaves `line-height` out. Without one it takes its `line-height`, but only when that is above the font size; a field with `line-height: 1` is therefore higher than before on iOS, Android, macOS and Windows. On macOS and Windows the text, the caret and the input method's window follow this line, and text that stood 1 px too high is in its place. A `<TextInput multiline>` there takes the normal line of its font for `line-height: normal`; before, it took 1.25 times the font size.
