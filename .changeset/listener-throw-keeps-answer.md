---
"@bake-native/core": patch
---

An event listener that throws no longer changes what the event does, as in the DOM. The other listeners still run, and `preventDefault()` counts also when it was called before the throw or by a parent. So a checkbox, a radio button, a switch and its label end in the same state with and without the throw. The error is in the host log as `Uncaught …` with its stack, and `bake dev` opens its error view for it.

`stopPropagation()` in a capture listener of the pressed element now also stops its bubble listeners, such as `onClick`, as in the DOM.
