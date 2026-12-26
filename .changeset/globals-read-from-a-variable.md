---
"@bake-native/compiler": patch
"bake-native": patch
---

`WebSocket` and `matchMedia()` now work on native targets when code reads them from a variable that holds the global object, for example `const root = typeof window !== 'undefined' ? window : globalThis; new root.WebSocket(url)`. Before, the build left them out without a word, and the call failed when the app ran. An update that uses `fetch()` or `crypto` this way now also names them in its manifest, so an app that is too old for them does not take the update.

The build follows variables, `? :`, `||`, `??`, a function that returns the global object, `Function('return this')()` and the arguments of a function that is called at once. It does not follow a property that holds the global object, which includes what a CommonJS module exports, or a name computed at run time.
