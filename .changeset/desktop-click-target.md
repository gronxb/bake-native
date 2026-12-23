---
"@bake-native/core": patch
---

On macOS and Windows a click goes to the element that was pressed, as in a browser. Before, the release moved the focus and pressed whatever was under the pointer by then, also a button that came there during the press. A focused field that gets hidden now loses the focus and sends one `onBlur`.
