---
"@bake-native/compiler": patch
"bake-native": patch
---

A function may now hand on a global that native targets do not have, when every caller checks the result: `const fonts = () => globalThis.fonts; fonts()?.size` builds. The same holds for a value that is passed to a function which checks its parameter. Before, the build refused the read itself, also in libraries whose callers were all safe.

A caller that uses the value without a check is still refused, and the message now stands at that caller with the repair, `fonts()?.add`. The build also still refuses a function whose callers it cannot all see: one that is exported from the bundle, passed on, stored on an object, written twice, or that calls itself.
