---
'@bake-native/core': patch
---

A focused field that becomes hidden (`display: none` or `visibility: hidden`, on itself or from a parent) loses the focus in the same update on every native target, as in a browser. On Android the focus then goes to no other field after key input, so the keyboard closes.
