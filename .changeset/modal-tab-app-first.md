---
"@bake-native/core": patch
---

On the web, a key handler of the app now gets Tab before an open `Modal` moves the focus, as in a `<dialog>`. After `event.preventDefault()` the focus stays where it is or where the handler puts it. Ctrl+Tab and Cmd+Tab are left to the browser. Without a handler that cancels it, Tab still goes around inside the `Modal`. After `event.stopPropagation()` the browser moves the focus: it stays in the `Modal`, but after the last control Tab leaves the page once, as in a `<dialog>`.
