---
'@bake-native/core': patch
---

iOS and Android: `root.destroy()` no longer crashes when code that the page itself called closes it, such as a native module method or a native view that gets another size. The page disappears at once. The function that is running goes on and can still call your modules, and then everything is freed. Code after an `await` or in a `.then` may not run any more, and new timers, frames, requests, sockets and dialogs do not start. One line in the log says so.
