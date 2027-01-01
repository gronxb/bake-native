---
'@bake-native/core': patch
---

An update that a listener made no longer stays off the screen when the listener then throws. Waiting microtasks, such as a scheduled commit, now run also after an error in an event listener, in a chunk of a stream or at the top level of a bundle, as in a browser.
