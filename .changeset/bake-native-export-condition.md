---
"@bake-native/bundler-vite": minor
"@bake-native/core": minor
"bake-native": minor
---

Support the `"bake-native"` `package.json` `exports` condition on native targets (iOS, Android, macOS, Windows, native Web Workers, and incremental native HMR) and add `"customConditions": ["bake-native"]` to `@bake-native/core/tsconfig.native.json`, while keeping standard web resolution on web builds and web prefetch probes.
