---
"@bake-native/core": patch
"@bake-native/octane": patch
"@bake-native/react": patch
---

React and Octane `TextInput` now use `border-box` on Web and native, including multiline fields. Padding and borders fit inside the specified `width` and `height`. Set `box-sizing: content-box` to keep the previous Octane sizing.

Unstyled native HTML text inputs now match the Web's `content-box` default. Set `box-sizing: border-box` to include padding and borders in their dimensions. Search inputs keep their `border-box` default.
