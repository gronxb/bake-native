---
"@bake-native/core": patch
"@bake-native/react": patch
---

Native text fields now use the same `content-box` default as HTML text inputs on the Web. Padding and borders add to the specified `width` and `height`. Set `box-sizing: border-box` to include them in those dimensions. React `TextInput` and HTML search inputs already use `border-box` by default.
