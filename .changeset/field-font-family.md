---
"@bake-native/core": patch
---

On iOS and Android, `<input>`, `<textarea>` and `<TextInput>` draw their value and their placeholder with the fonts of `font-family`, as `<Text>` does. Each character takes the first font of the list that has it. Before, a field was always drawn in the app's default font. On iOS, a placeholder that the app removes from a `<textarea>` now goes away; before, the old one stayed.
