---
'@bake-native/core': patch
---

An `onLayout` handler that changes the layout on every call no longer stops the app on iOS, Android, macOS and Windows. As with `ResizeObserver` in a browser, only nodes deeper than the shallowest one just told are told again in the same frame. The rest waits for the next frame and then gets the newest box. If a handler caused that, the console shows `ResizeObserver loop completed with undelivered notifications.` once per frame.

**Behavior change:** a second commit that changes the box of an observed parent, or of the same node, in the same frame calls `onLayout` in the next frame, once, with the last box. Before, every commit called it at once. A listener that only moves another box, by a transform or a scroll, causes no `onLayout` call for that box in the same round.
