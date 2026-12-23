---
"@bake-native/compiler": patch
"bake-native": patch
---

Native builds accept packages such as `dayjs` whose wrapper reads `self` only where `globalThis` or CommonJS is missing. A `self` that a native target would really read is still an error. `global`, Node's name for the global object, is `globalThis` in a native build: `lodash` works.
