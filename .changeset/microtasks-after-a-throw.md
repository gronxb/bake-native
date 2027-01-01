---
'@bake-native/core': patch
---

An update that a listener made no longer stays off the screen when the listener then throws. Waiting microtasks, such as a scheduled commit, now run once the outermost call from the host has ended, also after an error, as in a browser. An event that arrives while a listener runs, for example from `video.play()`, no longer splits the updates of that listener into two commits.

Errors are handled as in a browser too:

- Each error of a microtask reaches the console, also after a timer or an animation frame that threw, and the other microtasks still run.
- `preventDefault()` keeps its effect when a microtask of the same event throws.
- A media query listener that throws no longer swallows the `layout` event.
