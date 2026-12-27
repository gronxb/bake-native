---
"@bake-native/core": patch
---

A view can tell an event while the host itself lays the page out again, for example after a turn of the phone. That event now reaches the app after the update, once and in order, as long as its view is still part of the page: a field that JavaScript has removed tells nothing. On Android a field that the turn hides tells its `onChange` and then its `onBlur`, and a native view of the app can send an event or call `root.sendEvent()`, `root.settlePromise()` or `root.evalScript()` from its prop setter: each runs right after the update. On iOS the same is true for an event from the initializer of a native view, and a layout that such a view forces no longer starts a second update inside the first.
