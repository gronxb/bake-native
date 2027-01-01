---
'@bake-native/core': patch
---

An update that a listener made no longer stays off the screen when the listener then throws. Waiting microtasks, such as a scheduled commit, now run once the outermost call from the host has ended, also after an error, as in a browser. Each error of a microtask reaches the console and the other microtasks still run. An event that arrives while a listener runs, for example from `video.play()`, no longer splits the updates of that listener into two commits.
