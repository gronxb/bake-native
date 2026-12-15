---
"@bake-native/core": patch
"@bake-native/testing-react": patch
"@bake-native/testing-octane": patch
---

`@bake-native/testing-react` and `@bake-native/testing-octane` now provide the native `requestAnimationFrame` and `cancelAnimationFrame` globals in Node.js, so components that animate with them render in tests as on device (the React blank starter threw `ReferenceError: requestAnimationFrame is not defined`). Frames run every 16 ms with a `performance.now()` timestamp, follow fake timers, and are cleared by `cleanup()`; an environment that already has `requestAnimationFrame` keeps its own. Both packages now ship a README.
