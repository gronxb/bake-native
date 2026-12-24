---
'@bake-native/core': patch
---

A focused field that becomes hidden (`display: none` or `visibility: hidden`, on itself or from a parent) loses the focus in the same update on every native target, as in a browser. On Android the keyboard now closes too when the field is hidden after a key such as Enter, and no other field gets the focus then, also not one of the host app.
