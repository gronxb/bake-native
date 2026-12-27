---
"@bake-native/core": patch
---

Fix a `Modal` on Android that put the cursor into a text field of the page. When a control in the `Modal` took the focus, the first field of the window got it too, also a field of the host app, and kept it until the `Modal` closed.
