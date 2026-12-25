---
"@bake-native/compiler": patch
"bake-native": patch
---

A library that reads `fetch` from a variable holding the global object, such as `node-fetch`'s file for browsers, now gets the full `fetch()` on native targets. Before, the build left it out without a word, and `response.headers.get()` failed when the app ran. The same holds for `Headers`, `URL`, `crypto`, `WebSocket`, `alert()` and the other globals that a build includes only when they are used.

The build follows variables, `? :`, `||`, `??`, a function that returns the global object, `Function('return this')()` and the arguments of a function that is called at once. It does not follow a property that holds the global object, which includes what a CommonJS module exports, or a name computed at run time.
