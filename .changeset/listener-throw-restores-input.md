---
'@bake-native/core': patch
---

When a listener throws, a controlled field or checkbox now goes back to the value of the app, as it does when the listener returns. Before, it kept the refused input of the user. The error still reaches the app unchanged. `keyup` is now cancelable, as in the browser: `event.preventDefault()` sets `event.defaultPrevented`.
