---
"@bake-native/core": patch
"@bake-native/compiler": patch
"bake-native": patch
---

A native build no longer leaves out `fetch()`, `crypto`, `WebSocket`, `matchMedia()` or the dialogs when code hands the global object on, for example `function load(g) { return g.fetch(url); } load(globalThis)`. Before, the full `fetch()` or `WebSocket` was missing in such an app, and no message said so.

Where the build cannot follow the global object, for example in a property, a list or a call of an unknown function, or cannot tell which name is read from it, it now includes all of them. Such an app grows by about 100 KB. An over-the-air update of it also asks for all of them in the host app, so a host app that is too old does not take the update.
